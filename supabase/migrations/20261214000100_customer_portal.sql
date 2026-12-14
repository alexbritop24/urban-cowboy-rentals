-- Apply to an isolated copy first. No anonymous grants or public object URLs.
begin;
create table private.renter_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null check (length(full_name) between 1 and 150),
  phone text not null check (phone ~ '^[0-9]{10,15}$'),
  business_name text check (length(business_name) between 1 and 200),
  updated_at timestamptz not null default now()
);
alter table private.renter_profiles enable row level security;
revoke all on private.renter_profiles from public, anon, authenticated;

create function public.get_my_renter_profile()
returns jsonb language sql stable security definer set search_path=pg_catalog as $$
 select jsonb_build_object('fullName',p.full_name,'phone',p.phone,'businessName',p.business_name)
 from private.renter_profiles p where user_id=private.verified_customer_id()
$$;
create function public.save_my_renter_profile(renter_name text, renter_phone text, business text default null)
returns void language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid := private.verified_customer_id();
begin
 if actor is null then raise exception 'Verify your account first.'; end if;
 insert into private.renter_profiles(user_id,full_name,phone,business_name)
 values(actor,btrim(renter_name),regexp_replace(renter_phone,'[ ().+-]','','g'),nullif(btrim(business),''))
 on conflict(user_id) do update set full_name=excluded.full_name, phone=excluded.phone,
 business_name=excluded.business_name, updated_at=now();
end $$;
revoke all on function public.get_my_renter_profile(),public.save_my_renter_profile(text,text,text) from public,anon;
grant execute on function public.get_my_renter_profile(),public.save_my_renter_profile(text,text,text) to authenticated;

-- A request counts once, even when it has multiple items, documents or activity events.
create function public.get_rental_performance()
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
declare today date := (now() at time zone 'America/Denver')::date;
begin
 if private.is_staff() is not true then raise exception using errcode='42501',message='Staff access required.'; end if;
 return (
 with completed as (
  select r.customer_user_id, r.customer_id,
    coalesce(a.finished, (r.return_date at time zone 'America/Denver')::date, r.rental_end_date) as day,
    a.finished is null as estimated
  from public.rental_requests r
  left join lateral (
    select (max(created_at) at time zone 'America/Denver')::date as finished
    from public.rental_activity where rental_request_id=r.id and event_type='rental_completed'
  ) a on true
  where r.status='completed' and not r.is_test_data
 ), totals as (
  select extract(year from day)::int as yr, count(*) as n from completed
  where day <= today group by 1
 ), customers as (
  select case when customer_user_id is not null then 'account:'||customer_user_id else 'contact:'||customer_id end as identity,
   count(*) as n from completed where customer_user_id is not null or customer_id is not null group by 1
 )
 select jsonb_build_object(
  'today',today,'lifetime',count(*),
  'ytd',count(*) filter(where day between date_trunc('year',today::timestamp)::date and today),
  'previous',count(*) filter(where day between (date_trunc('year',today::timestamp)-interval '1 year')::date and (today-interval '1 year')::date),
  'estimated',count(*) filter(where estimated and day<=today),
  'undated',count(*) filter(where day is null or day>today),
  'years',coalesce((select jsonb_object_agg(yr,n) from totals),'{}'),
  'customers',coalesce((select jsonb_object_agg(identity,n) from customers),'{}'),
  'reviews',coalesce((select jsonb_agg(r.id) from public.rental_requests r
   where not r.is_test_data and r.status in ('new','quote_sent','deposit_pending')
    and r.approval_status<>'approved' and exists(
     select 1 from public.rental_documents d where d.rental_request_id=r.id and d.is_current
      and ((d.document_type='insurance' and r.insurance_verification_status='pending')
        or (d.document_type='driver_license' and r.driver_license_verification_status='pending'))
    )),'[]')
 ) from completed);
end $$;
revoke all on function public.get_rental_performance() from public,anon;
grant execute on function public.get_rental_performance() to authenticated;

-- Never expose file names, private notes, object keys or staff identifiers to the customer.
create function private.portal_slots(r public.rental_requests)
returns jsonb language sql stable set search_path=pg_catalog as $$
 select jsonb_object_agg(kind,jsonb_build_object('state',state,'canUpload',
  state in ('missing','rejected') and r.status in ('quote_sent','deposit_pending')
  and r.approval_status<>'approved' and not r.is_test_data
  and not exists(select 1 from public.rental_agreements a where a.rental_request_id=r.id and a.locked_at is not null)
  and (select count(*) from public.rental_documents d where d.rental_request_id=r.id
       and d.document_type=kind and d.uploaded_by=r.customer_user_id and d.uploaded_at>now()-interval '24 hours')<5
 ))
 from (
  select kind, case when d.id is null then 'missing'
    when kind='insurance' then r.insurance_verification_status else r.driver_license_verification_status end state
  from (values ('driver_license'),('insurance')) t(kind)
  left join public.rental_documents d on d.rental_request_id=r.id and d.document_type=kind and d.is_current
 ) slots
$$;
revoke all on function private.portal_slots(public.rental_requests) from public,anon,authenticated;

create function public.get_my_document_slots(request_key uuid)
returns jsonb language sql stable security definer set search_path=pg_catalog as $$
 select private.portal_slots(r) from public.rental_requests r
 where r.id=request_key and r.customer_user_id=private.verified_customer_id() and not r.is_test_data
$$;
revoke all on function public.get_my_document_slots(uuid) from public,anon;
grant execute on function public.get_my_document_slots(uuid) to authenticated;

-- Apply the same visibility rule to direct downloads and to the list.
create or replace function private.owns_rental(request_id uuid)
returns boolean language sql stable security definer set search_path=pg_catalog as $$
 select exists(select 1 from public.rental_requests where id=request_id
  and customer_user_id=private.verified_customer_id() and not is_test_data)
$$;

create or replace function public.get_my_rentals()
returns jsonb language sql stable security definer set search_path=pg_catalog as $$
 select coalesce(jsonb_agg(jsonb_build_object(
  'id',r.id,'equipment',r.equipment_requested,'start_date',r.rental_start_date,'end_date',r.rental_end_date,
  'status',r.status,'quote_amount',r.quote_amount,
  'documents',case when r.status in ('quote_sent','deposit_pending') then private.portal_slots(r) end,
  'items',(select jsonb_agg(jsonb_build_object('id',i.equipment_id,'quantity',i.quantity) order by i.display_order)
    from public.rental_request_items i where i.rental_request_id=r.id),
  'agreements',(select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'number',a.agreement_number)),'[]')
    from public.rental_agreements a where a.rental_request_id=r.id and a.locked_at is not null),
  'invoices',(select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'number',i.invoice_number)),'[]')
    from public.invoices i where i.rental_request_id=r.id and i.issued_at is not null))
  order by r.created_at desc),'[]')
 from public.rental_requests r where r.customer_user_id=private.verified_customer_id() and not r.is_test_data
$$;

-- Preserve the staff endpoint, factoring out its validated storage and versioning transaction.
create or replace function private.record_rental_upload(
  actor_id uuid,
  target_rental_request_id uuid,
  document_type_value text,
  storage_bucket_value text,
  storage_path_value text,
  original_filename_value text,
  mime_type_value text,
  size_bytes_value bigint
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, private
as $$
declare
  new_document_id uuid := gen_random_uuid();
  prior_document public.rental_documents%rowtype;
  object_metadata jsonb;
  transition_operation text;
begin
  if document_type_value not in ('driver_license', 'insurance') then
    raise exception using errcode = '22023', message = 'Unsupported rental document type.';
  end if;

  if storage_bucket_value <> 'rental-documents'
    or storage_path_value !~ (
      '^' || target_rental_request_id::text || '/' || document_type_value ||
      '/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(pdf|jpg|jpeg|png)$'
    ) then
    raise exception using errcode = '22023', message = 'Invalid rental document storage path.';
  end if;

  if nullif(btrim(original_filename_value), '') is null
    or length(btrim(original_filename_value)) > 255
    or btrim(original_filename_value) ~ '[[:cntrl:]]'
    or position('/' in original_filename_value) > 0
    or position(chr(92) in original_filename_value) > 0 then
    raise exception using errcode = '22023', message = 'Invalid rental document filename.';
  end if;

  if mime_type_value not in ('application/pdf', 'image/jpeg', 'image/png')
    or size_bytes_value < 1
    or size_bytes_value > 10485760 then
    raise exception using errcode = '22023', message = 'Invalid rental document file metadata.';
  end if;

  if not (
    mime_type_value = 'application/pdf'
      and lower(original_filename_value) ~ '\.pdf$'
      and storage_path_value ~ '\.pdf$'
    or mime_type_value = 'image/jpeg'
      and lower(original_filename_value) ~ '\.(jpg|jpeg)$'
      and storage_path_value ~ '\.(jpg|jpeg)$'
    or mime_type_value = 'image/png'
      and lower(original_filename_value) ~ '\.png$'
      and storage_path_value ~ '\.png$'
  ) then
    raise exception using errcode = '22023',
      message = 'Rental document filename, object extension, and MIME type must match.';
  end if;

  perform 1 from public.rental_requests
  where id = target_rental_request_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Rental request not found.';
  end if;

  if exists (
    select 1 from public.rental_agreements
    where rental_request_id = target_rental_request_id
      and locked_at is not null
  ) then
    raise exception using errcode = '55000',
      message = 'Documents cannot be changed after Agreement finalization.';
  end if;

  select objects.metadata into object_metadata
  from storage.objects objects
  where objects.bucket_id = storage_bucket_value
    and objects.name = storage_path_value;

  if not found then
    raise exception using errcode = '55000',
      message = 'The rental document object was not stored.';
  end if;

  if coalesce((object_metadata ->> 'size')::bigint, -1) <> size_bytes_value
    or coalesce(object_metadata ->> 'mimetype', '') <> mime_type_value then
    raise exception using errcode = '22023',
      message = 'Stored object metadata does not match the validated upload.';
  end if;

  select * into prior_document
  from public.rental_documents
  where rental_request_id = target_rental_request_id
    and document_type = document_type_value
    and is_current
  for update;

  transition_operation := case document_type_value
    when 'insurance' then 'register_insurance'
    else 'register_driver_license'
  end;

  insert into private.rental_document_transition_contexts (
    transaction_id, rental_request_id, operation, new_document_id
  ) values (
    txid_current(), target_rental_request_id, transition_operation, new_document_id
  );

  if prior_document.id is not null then
    update public.rental_documents
    set
      is_current = false,
      replaced_at = now(),
      replaced_by = actor_id,
      replaced_by_document_id = new_document_id
    where id = prior_document.id;
  end if;

  insert into public.rental_documents (
    id,
    rental_request_id,
    document_type,
    storage_bucket,
    storage_path,
    original_filename,
    mime_type,
    size_bytes,
    uploaded_by,
    replaces_document_id
  ) values (
    new_document_id,
    target_rental_request_id,
    document_type_value,
    storage_bucket_value,
    storage_path_value,
    btrim(original_filename_value),
    mime_type_value,
    size_bytes_value,
    actor_id,
    prior_document.id
  );

  if document_type_value = 'insurance' then
    update public.rental_requests
    set
      insurance_verification_status = 'pending',
      insurance_reviewed_document_id = null,
      insurance_reviewed_by = null,
      insurance_reviewed_at = null,
      insurance_review_note = null,
      updated_at = now()
    where id = target_rental_request_id;
  end if;

  delete from private.rental_document_transition_contexts
  where transaction_id = txid_current()
    and rental_request_id = target_rental_request_id
    and operation = transition_operation;

  return new_document_id;
end;
$$;
revoke all on function private.record_rental_upload(uuid, uuid, text, text, text, text, text, bigint) from public,anon,authenticated;

create or replace function public.register_rental_document(
  target_rental_request_id uuid,
  document_type_value text,
  storage_bucket_value text,
  storage_path_value text,
  original_filename_value text,
  mime_type_value text,
  size_bytes_value bigint
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, private
as $$
declare
  actor_id uuid;
begin
  if not private.is_staff() then
    raise exception using errcode = '42501',
      message = 'Staff authorization is required to upload rental documents.';
  end if;

  actor_id := private.current_staff_actor_id();
  if actor_id is null then
    raise exception using errcode = '42501',
      message = 'A valid staff actor identity is required to upload rental documents.';
  end if;

  return private.record_rental_upload(actor_id, target_rental_request_id, document_type_value, storage_bucket_value,
    storage_path_value, original_filename_value, mime_type_value, size_bytes_value);
end;
$$;

-- The edge function derives the actor from its verified access token. A browser cannot invoke this.
create function public.register_customer_rental_document(
  actor_id uuid, target_rental_request_id uuid, document_type_value text,
  storage_path_value text, mime_type_value text, size_bytes_value bigint
)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare r public.rental_requests%rowtype;
begin
 select * into r from public.rental_requests where id=target_rental_request_id
  and customer_user_id=actor_id for update;
 if not found or not exists(select 1 from auth.users where id=actor_id and email_confirmed_at is not null)
  or (private.portal_slots(r)->document_type_value->>'canUpload') is distinct from 'true' then
  raise exception using errcode='42501', message='Upload unavailable. Refresh your rental.';
 end if;
 return private.record_rental_upload(actor_id,target_rental_request_id,document_type_value,
  'rental-documents',storage_path_value,document_type_value||substring(storage_path_value from '\.[a-z]+$'),
  mime_type_value,size_bytes_value);
end;
$$;
revoke all on function public.register_customer_rental_document(uuid,uuid,text,text,text,bigint) from public,anon,authenticated;
grant execute on function public.register_customer_rental_document(uuid,uuid,text,text,text,bigint) to service_role;
-- Staff must review the version they actually opened, even across multiple browser tabs.
create function public.review_current_insurance(target_rental_request_id uuid,
 expected_insurance_document_id uuid,verification_status_value text,review_note_value text default null)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
begin
 if private.is_staff() is not true then raise exception 'Staff access required.'; end if;
 perform 1 from public.rental_requests where id=target_rental_request_id for update;
 if not exists(select 1 from public.rental_documents where rental_request_id=target_rental_request_id
  and id=expected_insurance_document_id and document_type='insurance' and is_current) then
  raise exception 'Insurance changed. Refresh and review the current file.';
 end if;
 return public.review_rental_insurance(target_rental_request_id,verification_status_value,review_note_value);
end $$;
revoke all on function public.review_rental_insurance(uuid,text,text) from public,anon,authenticated;
revoke all on function public.review_current_insurance(uuid,uuid,text,text) from public,anon;
grant execute on function public.review_current_insurance(uuid,uuid,text,text) to authenticated;
commit;
