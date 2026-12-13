-- A staff attestation, separate from provider events and quote status.
begin;
create table public.rental_contact_confirmations (
  rental_request_id uuid primary key references public.rental_requests(id),
  method text not null check (method in ('sent_mail','spoke')),
  created_at timestamptz not null default now(),
  actor_id uuid not null
);
alter table public.rental_contact_confirmations enable row level security;
revoke all on public.rental_contact_confirmations from public,anon,authenticated;
grant select(rental_request_id,method,created_at) on public.rental_contact_confirmations to authenticated;
create policy staff_read_contact on public.rental_contact_confirmations
  for select to authenticated using (private.is_staff());

create function public.confirm_request_contact(request_key uuid, contact_method text)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare
  actor uuid := private.current_staff_actor_id();
  result public.rental_contact_confirmations%rowtype;
begin
  if private.is_staff() is not true or actor is null then raise exception 'Staff access required.'; end if;
  if contact_method is null or contact_method not in ('sent_mail','spoke') then raise exception 'Choose a contact method.'; end if;
  perform 1 from public.rental_requests where id=request_key and source='website'
    and status in ('new','quote_sent','deposit_pending') for update;
  if not found then raise exception 'Refresh and check the request status.'; end if;
  insert into public.rental_contact_confirmations (rental_request_id,method,actor_id)
    values (request_key,contact_method,actor) on conflict (rental_request_id) do nothing;
  select * into strict result from public.rental_contact_confirmations where rental_request_id=request_key;
  return jsonb_build_object('method', result.method, 'created_at', result.created_at);
end $$;
revoke all on function public.confirm_request_contact(uuid,text) from public,anon,authenticated;
grant execute on function public.confirm_request_contact(uuid,text) to authenticated;
commit;
