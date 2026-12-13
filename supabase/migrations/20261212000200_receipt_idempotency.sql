begin;
-- Keep the existing locked accounting transaction, but remove direct access
-- so every new posting has a stable operation key. No historical row rewrite.
create table if not exists private.invoice_payment_operations (
  operation_id uuid primary key,
  payment_id uuid not null references public.payments(id)
);
revoke all on private.invoice_payment_operations from public,anon,authenticated;
create index if not exists invoice_operation_payment_idx on private.invoice_payment_operations(payment_id);
create index if not exists payment_receipt_lookup
  on public.payments(payment_method,lower(btrim(reference_number))) where reference_number is not null;
revoke all on function public.record_invoice_payment(uuid,numeric,text,text,text)
  from public,anon,authenticated;

create or replace function public.post_invoice_payment(
  operation_id_value uuid,
  target_invoice_id uuid,
  payment_amount numeric,
  payment_method_value text,
  reference_number_value text default null,
  notes_value text default null
) returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare
  receipt text := nullif(lower(btrim(reference_number_value)), '');
  prior public.payments%rowtype;
  payment_key uuid;
  request_key uuid;
begin
  if not private.is_staff() then raise exception using errcode='42501', message='Staff access required.'; end if;
  if operation_id_value is null or target_invoice_id is null or payment_method_value is null
    or payment_amount is null or payment_amount<=0 or payment_amount>9999999999.99
    or payment_amount<>round(payment_amount,2) then
    raise exception 'A payment operation and a positive amount in cents are required.';
  end if;
  if payment_method_value<>'cash' and receipt is null then
    raise exception 'Enter the external receipt reference for this payment.';
  end if;
  -- Serialize even before receipt rows exist. A retry after full settlement
  -- must return the original result before checking the remaining balance.
  perform pg_advisory_xact_lock(7211,hashtext(operation_id_value::text));
  select p.* into prior from private.invoice_payment_operations o
    join public.payments p on p.id=o.payment_id where o.operation_id=operation_id_value;
  if prior.id is null and receipt is not null then
    perform pg_advisory_xact_lock(7212,hashtext(payment_method_value||':'||receipt));
    select p.* into prior from public.payments p
    where p.payment_method=payment_method_value and lower(btrim(p.reference_number))=receipt
      and (payment_method_value in ('square','stripe') or p.invoice_id=target_invoice_id)
    order by p.created_at,p.id limit 1;
  end if;
  if prior.id is not null then
    if prior.invoice_id is distinct from target_invoice_id or prior.amount is distinct from payment_amount
       or prior.payment_method is distinct from payment_method_value
       or nullif(lower(btrim(prior.reference_number)),'') is distinct from receipt
       or nullif(btrim(prior.notes),'') is distinct from nullif(btrim(notes_value),'') then
      raise exception 'Payment reference already used with different details. Reconcile the original receipt.';
    end if;
    payment_key:=prior.id;
  else
    select rental_request_id into request_key from public.invoices where id=target_invoice_id;
    perform 1 from public.rental_requests where id=request_key for update;
    payment_key:=public.record_invoice_payment(target_invoice_id,payment_amount,
      payment_method_value,reference_number_value,notes_value);
  end if;
  insert into private.invoice_payment_operations(operation_id,payment_id)
    values(operation_id_value,payment_key) on conflict(operation_id) do nothing;
  return payment_key;
end $$;
revoke all on function public.post_invoice_payment(uuid,uuid,numeric,text,text,text)
  from public,anon,authenticated;
grant execute on function public.post_invoice_payment(uuid,uuid,numeric,text,text,text) to authenticated;
commit;
