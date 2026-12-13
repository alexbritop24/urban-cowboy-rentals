-- Save a durable intent in the same transaction as each new website request.
-- No backfill. Existing customers must never get a cutover replay.
begin;
create table public.booking_alerts (
  rental_request_id uuid primary key references public.rental_requests(id),
  event_id uuid not null unique default gen_random_uuid(),
  state text not null default 'queued' check (state in
    ('queued','sending','accepted','unknown','rejected','suppressed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  attempts integer not null default 0,
  attempt_id uuid,
  http_status integer check (http_status between 100 and 599)
);
create index booking_alerts_waiting on public.booking_alerts(created_at) where state='queued';
alter table public.booking_alerts enable row level security;
revoke all on public.booking_alerts from public,anon,authenticated,service_role;
grant select(rental_request_id,event_id,state,updated_at,http_status,attempts)
  on public.booking_alerts to authenticated;
create policy staff_alerts on public.booking_alerts for select to authenticated using(private.is_staff());

create function private.queue_booking_alert() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
  insert into public.booking_alerts(rental_request_id) values(new.id);
  return null;
end $$;
revoke all on function private.queue_booking_alert() from public,anon,authenticated;
create trigger queue_booking_alert after insert on public.rental_requests
  for each row when (new.source='website' and new.is_test_data is false)
  execute function private.queue_booking_alert();

-- A stopped runner leaves 'sending' for reconciliation. Never blindly redeliver.
-- A fresh claim token prevents delayed results from overwriting a later attempt.
create function public.claim_booking_alert() returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare
  job public.booking_alerts%rowtype;
  r public.rental_requests%rowtype;
  lines jsonb;
begin
  select * into job from public.booking_alerts where state='queued'
    order by created_at,event_id limit 1 for update skip locked;
  if not found then return null; end if;
  select * into strict r from public.rental_requests where id=job.rental_request_id for share;
  if r.is_test_data or r.status<>'new' or r.source<>'website'
    or now()-job.created_at>interval '1 hour'
    or exists(select from public.rental_contact_confirmations where rental_request_id=r.id) then
    update public.booking_alerts set state='suppressed',updated_at=now() where event_id=job.event_id;
    return jsonb_build_object('suppressed',true);
  end if;
  select jsonb_agg(jsonb_build_object('equipmentId',equipment_id,'equipmentName',equipment_name,
    'quantity',quantity,'startDate',start_date,'endDate',end_date) order by display_order)
    into lines from public.rental_request_items where rental_request_id=r.id;
  update public.booking_alerts set state='sending',attempt_id=gen_random_uuid(),
    updated_at=now(),attempts=attempts+1,http_status=null where event_id=job.event_id returning * into job;
  return jsonb_build_object('attempt',job.attempt_id,'payload',jsonb_build_object(
    'eventId',job.event_id,'rentalRequestId',r.id,'eventType','new_request','source','website',
    'status','new','submittedAt',job.created_at,'customerType',r.customer_type,'fullName',r.full_name,
    'businessName',r.business_name,'phone',r.phone,'email',r.email,'equipmentRequested',r.equipment_requested,
    'pickupDate',r.pickup_date,'returnDate',r.return_date,'rentalDuration',r.rental_duration,
    'fulfillmentType',r.fulfillment_type,'items',coalesce(lines,'[]'::jsonb)));
end $$;

create function public.finish_booking_alert(event_key uuid, attempt_key uuid, response_code integer)
returns void language plpgsql security definer set search_path=pg_catalog as $$
begin
  update public.booking_alerts set updated_at=now(),http_status=response_code,
    state=case when response_code between 200 and 299 then 'accepted'
      when response_code between 400 and 499 and response_code not in (408,409) then 'rejected'
      else 'unknown' end
    where event_id=event_key and attempt_id=attempt_key and state='sending';
  if not found then raise exception 'No matching open attempt.'; end if;
end $$;

-- Trusted operator only, after checking n8n and the provider. Keep the event ID.
create function public.requeue_booking_alert(event_key uuid, previous_attempt uuid, confirmed_unsent boolean)
returns void language plpgsql security definer set search_path=pg_catalog as $$
begin
  if confirmed_unsent is not true then raise exception 'Verify no message was sent first.'; end if;
  update public.booking_alerts set state='queued',updated_at=now()
    where event_id=event_key and attempt_id=previous_attempt and attempts<3
    and (state in ('rejected','unknown') or (state='sending' and updated_at<now()-interval '5 minutes'))
    and created_at>now()-interval '1 hour';
  if not found then raise exception 'No eligible attempt. Review manually.'; end if;
end $$;
revoke all on function public.claim_booking_alert(),public.finish_booking_alert(uuid,uuid,integer),
  public.requeue_booking_alert(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.claim_booking_alert(),public.finish_booking_alert(uuid,uuid,integer),
  public.requeue_booking_alert(uuid,uuid,boolean) to service_role;

create function public.get_rental_desk_readiness() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
begin
  if private.is_staff() is not true then raise exception 'Staff access required.'; end if;
  return jsonb_build_object(
    'items',private.is_feature_enabled('multi_item_rental_requests'),
    'payment',(select configuration_value from private.rental_approval_configuration where configuration_key='payment_policy'),
    'paymentsReady',to_regprocedure('public.post_invoice_payment(uuid,uuid,numeric,text,text,text)') is not null,
    'contactReady',to_regprocedure('public.confirm_request_contact(uuid,text)') is not null);
end $$;
revoke all on function public.get_rental_desk_readiness() from public,anon,authenticated;
grant execute on function public.get_rental_desk_readiness() to authenticated;
commit;
