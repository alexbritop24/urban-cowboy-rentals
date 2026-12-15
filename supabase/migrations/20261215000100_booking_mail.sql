-- Only future website requests get recipients. Never replay the old combined queue.
begin;
alter table public.booking_alerts add column recipients jsonb;
grant select(recipients) on public.booking_alerts to authenticated;

-- The previous worker must stop before cutover. Its 2xx response cannot establish
-- which address received a message. Retain those outcomes for manual review.
revoke execute on function public.claim_booking_alert(),public.finish_booking_alert(uuid,uuid,integer),
  public.requeue_booking_alert(uuid,uuid,boolean) from service_role;

create table private.booking_mail (
  event_id uuid not null references public.booking_alerts(event_id),
  audience text not null check (audience in ('staff','customer')),
  queued_at timestamptz not null default now(),
  attempt_id uuid unique,
  started_at timestamptz,
  attempts integer not null default 0 check (attempts between 0 and 3),
  state text not null default 'queued' check (state in
    ('queued','sending','accepted','unknown','rejected','suppressed')),
  primary key (event_id,audience)
);
create index waiting_mail on private.booking_mail(queued_at,event_id,audience) where state='queued';
create table private.booking_mail_attempts (
  attempt_id uuid primary key,
  event_id uuid not null,
  audience text not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  verified_unsent_at timestamptz,
  http_status integer check (http_status between 100 and 599),
  gmail_id text,
  foreign key(event_id,audience) references private.booking_mail(event_id,audience)
);
alter table private.booking_mail enable row level security;
alter table private.booking_mail_attempts enable row level security;
revoke all on private.booking_mail,private.booking_mail_attempts from public,anon,authenticated,service_role;

create or replace function private.queue_booking_alert() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare key uuid;
begin
  insert into public.booking_alerts(rental_request_id,recipients)
    values(new.id,'{"staff":"queued","customer":"queued"}') returning event_id into key;
  insert into private.booking_mail(event_id,audience) values(key,'staff'),(key,'customer');
  return null;
end $$;

-- Serialize the two summary writes on the parent. Never expose Gmail IDs to clients.
create function private.reflect_booking_mail() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare states jsonb;
begin
  select recipients || jsonb_build_object(new.audience,new.state) into strict states
    from public.booking_alerts where event_id=new.event_id for update;
  update public.booking_alerts set recipients=states, updated_at=clock_timestamp(),
    attempts=attempts+case when new.state='sending' then 1 else 0 end,
    state=case
      when states->>'staff'=states->>'customer' then states->>'staff'
      when 'unknown' in (states->>'staff',states->>'customer') then 'unknown'
      when 'rejected' in (states->>'staff',states->>'customer') then 'rejected'
      when 'sending' in (states->>'staff',states->>'customer') then 'sending'
      when 'queued' in (states->>'staff',states->>'customer') then 'queued'
      else 'suppressed' end
    where event_id=new.event_id;
  return null;
end $$;
revoke all on function private.reflect_booking_mail() from public,anon,authenticated;
create trigger reflect_booking_mail after update of state on private.booking_mail
  for each row execute function private.reflect_booking_mail();

create function public.claim_booking_mail() returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare job private.booking_mail%rowtype; r public.rental_requests%rowtype; lines jsonb;
begin
  select * into job from private.booking_mail where state='queued'
    order by queued_at,event_id,audience for update skip locked limit 1;
  if not found then return null; end if;
  select req.* into strict r from public.rental_requests req
    join public.booking_alerts a on req.id=a.rental_request_id
    where a.event_id=job.event_id for share of req;
  if r.is_test_data or r.status is distinct from 'new' or r.source is distinct from 'website'
    or now()-job.queued_at>interval '1 hour'
    or exists(select from public.rental_contact_confirmations where rental_request_id=r.id) then
    update private.booking_mail set state='suppressed'
      where event_id=job.event_id and audience=job.audience;
    return jsonb_build_object('suppressed',true);
  end if;
  select jsonb_agg(jsonb_build_object('equipment',equipment_name,'quantity',quantity,
    'start',start_date,'end',end_date) order by display_order)
    into lines from public.rental_request_items where rental_request_id=r.id;
  update private.booking_mail set state='sending',started_at=now(),
    attempt_id=gen_random_uuid(),attempts=attempts+1
    where event_id=job.event_id and audience=job.audience returning * into job;
  insert into private.booking_mail_attempts(attempt_id,event_id,audience)
    values(job.attempt_id,job.event_id,job.audience);
  return jsonb_build_object('event',job.event_id,'attempt',job.attempt_id,
    'audience',job.audience,'email',case when job.audience='customer' then r.email end,
    'items',lines);
end $$;

create function public.finish_booking_mail(attempt uuid, response_code integer, message_id text)
returns text language plpgsql security definer set search_path=pg_catalog as $$
declare result text;
begin
  result:=case
    when response_code between 200 and 299 and message_id ~ '^[a-zA-Z0-9_-]{1,128}$' then 'accepted'
    when response_code between 400 and 499 and response_code not in (408,409) then 'rejected'
    else 'unknown' end;
  update private.booking_mail set state=result where state='sending' and attempt_id=attempt;
  if not found then raise exception 'No matching open attempt.'; end if;
  update private.booking_mail_attempts set finished_at=now(),http_status=response_code,
    gmail_id=case when result='accepted' then message_id end where attempt_id=attempt;
  return result;
end $$;

create function public.requeue_booking_mail(previous_attempt uuid, confirmed_unsent boolean)
returns void language plpgsql security definer set search_path=pg_catalog as $$
begin
  if confirmed_unsent is not true then raise exception 'Verify no message was sent first.';end if;
  update private.booking_mail set state='queued',attempt_id=null,started_at=null
    where attempt_id=previous_attempt and attempts<3 and queued_at>now()-interval '1 hour'
    and (state in ('rejected','unknown') or (state='sending' and started_at<now()-interval '5 minutes'));
  if not found then raise exception 'No eligible attempt. Review manually.';end if;
  update private.booking_mail_attempts set verified_unsent_at=now() where attempt_id=previous_attempt;
end $$;
revoke all on function public.claim_booking_mail(),public.finish_booking_mail(uuid,integer,text),
 public.requeue_booking_mail(uuid,boolean) from public,anon,authenticated;
grant execute on function public.claim_booking_mail(),public.finish_booking_mail(uuid,integer,text),
 public.requeue_booking_mail(uuid,boolean) to service_role;
commit;
