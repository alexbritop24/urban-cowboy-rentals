-- Rehearse on isolated staging. Move the n8n logger off anonymous inserts
-- before rollout. A committed business event does not prove email delivery.
begin;
create table if not exists public.automation_logs (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  rental_request_id uuid references public.rental_requests(id),
  event_type text not null, channel text not null, status text not null, message text
);
alter table public.automation_logs enable row level security;
do $$
declare p text;
begin
  for p in select policyname from pg_policies
    where schemaname='public' and tablename='automation_logs' loop
    execute format('drop policy %I on public.automation_logs', p);
  end loop;
end $$;
revoke all on public.automation_logs from public, anon, authenticated;
-- Old free-text messages may contain names. Do not return them to the UI.
grant select (id,created_at,rental_request_id,event_type,channel,status)
  on public.automation_logs to authenticated;
create policy staff_history on public.automation_logs
  for select to authenticated using (private.is_staff());

-- Separate trusted records from previously client-authored "success" rows.
create table if not exists public.rental_activity (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  rental_request_id uuid not null references public.rental_requests(id),
  event_type text not null,
  status text not null default 'recorded' check (status='recorded'),
  channel text not null default 'system' check (channel='system')
);
alter table public.rental_activity enable row level security;
revoke all on public.rental_activity from public, anon, authenticated;
grant select on public.rental_activity to authenticated;
drop policy if exists staff_activity on public.rental_activity;
create policy staff_activity on public.rental_activity
  for select to authenticated using (private.is_staff());
create index if not exists rental_activity_request_time
  on public.rental_activity(rental_request_id,created_at desc);
create index if not exists rental_activity_time on public.rental_activity(created_at desc);

create or replace function private.guard_request_operations()
returns trigger language plpgsql security definer set search_path=pg_catalog as $$
declare
  inv public.invoices%rowtype;
  next_states text[];
begin
  if tg_op='INSERT' then
    if new.status is distinct from 'new' or new.payment_status is distinct from 'unpaid'
      or new.deposit_status is distinct from 'not_required'
      or new.delivery_status is distinct from 'not_scheduled' then
      raise exception 'New requests must begin unconfirmed, unscheduled and unpaid.';
    end if;
    return new;
  end if;

  if old.status is distinct from new.status then
    if new.status='cancelled' and old.approval_status <> 'approved'
       and old.status not in ('completed','cancelled','active_rental','return_due','returned','inspection') then
      next_states := array['cancelled'];
    else
      next_states := case
        when old.status in ('new','quote_sent','deposit_pending')
          then array['quote_sent','deposit_pending','confirmed']
        when old.status='confirmed'
          then array['preparing_equipment','scheduled_delivery','pickup_scheduled','active_rental']
        when old.status='preparing_equipment'
          then array['scheduled_delivery','pickup_scheduled','active_rental']
        when old.status in ('scheduled_delivery','pickup_scheduled') then array['active_rental']
        when old.status='active_rental' then array['return_due','returned']
        when old.status='return_due' then array['returned']
        when old.status='returned' then array['inspection','completed']
        when old.status='inspection' then array['completed']
        else array[]::text[] end;
    end if;
    if new.status is null or not (new.status=any(next_states)) then
      raise exception 'Invalid rental transition. Refresh the request and follow the next available step.';
    end if;
    if new.status in ('quote_sent','deposit_pending') then
      if coalesce(new.quote_amount,0)<=0 then
        raise exception 'Save a positive quote first.';
      end if;
    elsif new.status <> 'cancelled' and new.approval_status is distinct from 'approved' then
      raise exception 'Formal approval is required before confirmation or release.';
    end if;
  end if;
  if new.delivery_status is distinct from old.delivery_status
    and (new.approval_status is distinct from 'approved' or new.status in ('completed','cancelled')
      or new.delivery_status is null
      or new.delivery_status not in ('not_scheduled','pickup','delivery_needed','scheduled',
                                   'out_for_delivery','delivered','return_pickup_needed','returned')
      or (new.delivery_status in ('out_for_delivery','delivered','return_pickup_needed')
          and new.status not in ('scheduled_delivery','active_rental','return_due'))
      or (new.delivery_status='returned' and new.status not in ('returned','inspection'))) then
    raise exception 'Check approval and rental progress before updating delivery.';
  end if;

  if new.payment_status is distinct from old.payment_status
     or new.deposit_status is distinct from old.deposit_status then
    select * into inv from public.invoices
      where rental_request_id=new.id and invoice_type='original_rental'
        and issued_at is not null and status not in ('cancelled','void')
      order by issued_at desc limit 1;
    if not found or new.payment_status is distinct from
      (case when inv.balance_due=0 and inv.payment_status='paid' then 'paid'
            when inv.amount_paid>0 then 'partial' else 'unpaid' end)
      or new.deposit_status is distinct from
      (case when inv.deposit_amount=0 then 'not_required'
            when inv.amount_paid>=inv.deposit_amount then 'paid' else 'required' end) then
      raise exception 'Payment and deposit status must match the issued invoice.';
    end if;
  end if;
  return new;
end $$;
revoke all on function private.guard_request_operations() from public,anon,authenticated;
drop trigger if exists rental_guard_operations on public.rental_requests;
create trigger rental_guard_operations before insert or update on public.rental_requests
  for each row execute function private.guard_request_operations();

create or replace function private.record_rental_activity()
returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin
  if tg_op='INSERT' then
    insert into public.rental_activity (rental_request_id,event_type) values(new.id,'new_request');
  else
    if new.status is distinct from old.status then
      insert into public.rental_activity(rental_request_id,event_type)
      values (new.id,case new.status when 'completed' then 'rental_completed'
        when 'cancelled' then 'booking_cancelled' when 'return_due' then 'return_reminder'
        else new.status end);
    end if;
    if new.approval_status is distinct from old.approval_status then
      insert into public.rental_activity(rental_request_id,event_type)
      values (new.id,'approval_'||new.approval_status);
    end if;
    if new.payment_status is distinct from old.payment_status then
      insert into public.rental_activity(rental_request_id,event_type)
      values (new.id,'payment_'||new.payment_status);
    end if;
  end if;
  return new;
end $$;
revoke all on function private.record_rental_activity() from public,anon,authenticated;
drop trigger if exists rental_record_activity on public.rental_requests;
create trigger rental_record_activity after insert or update on public.rental_requests
  for each row execute function private.record_rental_activity();

create or replace function private.sync_request_invoice_state()
returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin
  if new.invoice_type='original_rental' and new.issued_at is not null
     and new.status not in ('cancelled','void') then
    update public.rental_requests set
      payment_status=case when new.balance_due=0 and new.payment_status='paid' then 'paid'
                          when new.amount_paid>0 then 'partial' else 'unpaid' end,
      deposit_status=case when new.deposit_amount=0 then 'not_required'
                          when new.amount_paid>=new.deposit_amount then 'paid' else 'required' end
    where id=new.rental_request_id;
  end if;
  return new;
end $$;
revoke all on function private.sync_request_invoice_state() from public,anon,authenticated;
drop trigger if exists sync_request_invoice_state on public.invoices;
create trigger sync_request_invoice_state after insert or update of issued_at,amount_paid,payment_status
  on public.invoices for each row execute function private.sync_request_invoice_state();
commit;
