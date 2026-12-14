-- No flag, payment policy, historical booking, or enabled legal text changes.
begin;

-- A one-machine booking always needs a real line, even when the multi-item
-- editor is disabled. The deferred trigger runs after explicit RPC inserts.
create or replace function private.complete_single_item()
returns trigger language plpgsql security definer set search_path=pg_catalog as $$
declare item private.rental_equipment_catalog%rowtype;
begin
  if exists(select from public.rental_request_items where rental_request_id=new.id) then
    return null;
  end if;
  if new.pickup_date is null or new.return_date is null
     or not isfinite(new.pickup_date) or not isfinite(new.return_date)
     or new.return_date<=new.pickup_date then
    raise exception 'Select valid pickup and return times.';
  end if;
  select * into strict item from private.rental_equipment_catalog
    where rentable and status='active' and equipment_name=new.equipment_requested for share;
  insert into public.rental_request_items
    (rental_request_id,display_order,equipment_id,equipment_name,start_date,end_date,
     quantity,daily_rate,serial_number)
    values(new.id,0,item.equipment_id,item.equipment_name,new.pickup_date,new.return_date,
           1,item.daily_rate,item.serial_number);
  return null;
exception when no_data_found or too_many_rows then
  raise exception 'Select one active machine from the catalog.';
end $$;
revoke all on function private.complete_single_item() from public,anon,authenticated;

create or replace function private.rental_calendar_ranges_overlap(
  new_start timestamptz,new_end timestamptz,existing_start timestamptz,existing_end timestamptz)
returns boolean language sql immutable strict set search_path=pg_catalog as $$
 select (new_start at time zone 'America/Denver')::date <= (existing_end at time zone 'America/Denver')::date
    and (existing_start at time zone 'America/Denver')::date <= (new_end at time zone 'America/Denver')::date
$$;

-- An open agreement holds the unit. An inquiry/quote alone never does.
-- Legacy commitments may have request lines only, or a single header only.
create function private.unit_is_held(excluded uuid, unit_id text, unit_serial text,
  starts timestamptz, ends timestamptz)
returns boolean language sql stable security definer set search_path=pg_catalog as $$
 with orders as (
   select r.*, exists(select from public.rental_agreements a
     where a.rental_request_id=r.id and a.status<>'cancelled') as has_agreement
   from public.rental_requests r
   where r.id is distinct from excluded and r.status<>'completed'
     and (r.status<>'cancelled' or r.approval_status='approved')
     and r.approval_status<>'reversed'
 ), held as (
   select * from orders where has_agreement or approval_status='approved'
     or status in ('confirmed','preparing_equipment','scheduled_delivery','pickup_scheduled',
                   'active_rental','return_due','returned','inspection')
 ), lines as (
   select r.status,i.equipment_id,i.serial_number,i.start_date,i.end_date
   from held r join public.rental_agreements a on a.rental_request_id=r.id and a.status<>'cancelled'
   join public.agreement_items i on i.rental_agreement_id=a.id
   union all
   select r.status,i.equipment_id,i.serial_number,i.start_date,i.end_date
   from held r join public.rental_request_items i on i.rental_request_id=r.id
   where not exists(select from public.rental_agreements a join public.agreement_items ai
     on ai.rental_agreement_id=a.id where a.rental_request_id=r.id and a.status<>'cancelled')
   union all
   select r.status,c.equipment_id,c.serial_number,r.pickup_date,r.return_date
   from held r join private.rental_equipment_catalog c on c.equipment_name=r.equipment_requested
   where not exists(select from public.rental_request_items i where i.rental_request_id=r.id)
     and not exists(select from public.rental_agreements a join public.agreement_items ai
       on ai.rental_agreement_id=a.id where a.rental_request_id=r.id and a.status<>'cancelled')
 )
 select exists(select from lines l
   where (case when nullif(trim(unit_serial),'') is not null and nullif(trim(l.serial_number),'') is not null
            then lower(trim(l.serial_number))=lower(trim(unit_serial))
            else l.equipment_id=unit_id end)
     and (l.start_date is null or l.end_date is null or l.end_date<=l.start_date
       or private.rental_calendar_ranges_overlap(starts,ends,l.start_date,
         case when l.status in ('returned','inspection')
            or (l.status in ('active_rental','return_due') and l.end_date<now())
           then 'infinity'::timestamptz else l.end_date end)))
$$;
revoke all on function private.unit_is_held(uuid,text,text,timestamptz,timestamptz) from public,anon,authenticated;

create or replace function public.has_rental_request_conflict(
 requested_equipment_name text,requested_pickup timestamptz,requested_return timestamptz)
returns boolean language plpgsql stable security definer set search_path=pg_catalog as $$
declare unit private.rental_equipment_catalog%rowtype;
begin
 if requested_pickup is null or requested_return is null or requested_return<=requested_pickup
    or not isfinite(requested_pickup) or not isfinite(requested_return) then
   raise exception using errcode='22023',message='Select valid pickup and return times.';
 end if;
 select * into strict unit from private.rental_equipment_catalog
   where equipment_name=requested_equipment_name and status='active' and rentable;
 return private.unit_is_held(null,unit.equipment_id,unit.serial_number,requested_pickup,requested_return);
exception when no_data_found or too_many_rows then
 raise exception using errcode='22023',message='Select an active catalog item.';
end $$;
revoke all on function public.has_rental_request_conflict(text,timestamptz,timestamptz) from public;
grant execute on function public.has_rental_request_conflict(text,timestamptz,timestamptz) to anon,authenticated;

create or replace function private.rental_approval_has_conflict(target_rental_request_id uuid)
returns boolean language sql stable security definer set search_path=pg_catalog as $$
 select exists(select from private.rental_approval_schedule_items(target_rental_request_id) i
   where private.unit_is_held(target_rental_request_id,i.equipment_id,i.serial_number,i.start_date,i.end_date))
$$;

-- Preserve all existing snapshot and approval safeguards. Abort on schema drift.
do $change$
declare
 src text:=pg_get_functiondef('public.create_rental_agreement_for_request(uuid)'::regprocedure);
 gate text:=$old$if not private.is_feature_enabled('multi_item_rental_requests') then$old$;
 old_check text:=$old$    select exists (
      select 1
      from public.rental_request_items requested
      join public.agreement_items reserved
        on reserved.equipment_id = requested.equipment_id
       and requested.start_date <= reserved.end_date
       and reserved.start_date <= requested.end_date
      join public.rental_agreements agreements
        on agreements.id = reserved.rental_agreement_id
       and agreements.status <> 'cancelled'
      where requested.rental_request_id = target_rental_request_id
    ) into conflicting_item_exists;$old$;
begin
 if strpos(src,gate)=0 or strpos(src,old_check)=0 then raise exception 'Unexpected agreement workflow.';end if;
 src:=replace(src,gate,'if normalized_item_count > 1 and not private.is_feature_enabled(''multi_item_rental_requests'') then');
 execute replace(src,old_check,$new$    perform private.lock_rental_approval_resources(target_rental_request_id);
    conflicting_item_exists:=private.rental_approval_has_conflict(target_rental_request_id);$new$);
end $change$;

create or replace function private.assert_no_serialized_item_overlaps(authoritative_items jsonb)
returns void language plpgsql stable security definer set search_path=pg_catalog as $$
begin
 if exists(select from jsonb_array_elements(authoritative_items) with ordinality a(v,n)
   join jsonb_array_elements(authoritative_items) with ordinality b(v,n)
     on a.n<b.n and nullif(lower(trim(a.v->>'serial_number')),'')=lower(trim(b.v->>'serial_number'))
     and private.rental_calendar_ranges_overlap((a.v->>'start_date')::timestamptz,(a.v->>'end_date')::timestamptz,
       (b.v->>'start_date')::timestamptz,(b.v->>'end_date')::timestamptz)) then
   raise exception using errcode='22023', message='A serialized equipment unit cannot have overlapping rental periods in one request.';
 end if;
end $$;

-- Confirm the legacy multi-item flag separately from single-line tracking.
create or replace function public.get_rental_desk_readiness() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
begin
  if private.is_staff() is not true then raise exception 'Staff access required.'; end if;
  return jsonb_build_object(
    'items',private.is_feature_enabled('multi_item_rental_requests'),
    'singleItemTracking',exists(select from pg_trigger where tgrelid='public.rental_requests'::regclass
      and tgname='complete_single_item' and tgenabled in ('O','A') and tgdeferrable and tginitdeferred),
    'payment',(select configuration_value from private.rental_approval_configuration where configuration_key='payment_policy'),
    'paymentsReady',to_regprocedure('public.post_invoice_payment(uuid,uuid,numeric,text,text,text)') is not null,
    'contactReady',to_regprocedure('public.confirm_request_contact(uuid,text)') is not null);
end $$;

-- A reversal cannot release a unit already out. Inspection is the last step before closing.
create function private.guard_unit_release()
returns trigger language plpgsql set search_path=pg_catalog as $$
begin
 if new.approval_status='reversed' and old.approval_status='approved'
   and old.status in ('active_rental','return_due','returned','inspection','completed') then
    raise exception 'Equipment has left the yard. Record return and inspection instead.';
 end if;
 if old.status='returned' and new.status='completed' then
   raise exception 'Complete the return inspection before closing the rental.';
 end if;
 return new;
end $$;
revoke all on function private.guard_unit_release() from public,anon,authenticated;
create trigger guard_unit_release before update of approval_status,status on public.rental_requests
 for each row execute function private.guard_unit_release();
commit;
