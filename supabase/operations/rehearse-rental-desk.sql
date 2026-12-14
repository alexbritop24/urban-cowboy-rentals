-- Isolated synthetic database ONLY. No approval or activation in hosted projects.
-- Caller must set the session marker explicitly on its disposable connection.
begin;
do $$
begin
  if current_setting('ucr.disposable_rehearsal',true) is distinct from 'synthetic'
    or exists(select from public.rental_requests)
    or exists(select from public.rental_agreements) or exists(select from public.invoices) then
    raise exception 'Use a disposable empty rehearsal database.';
  end if;
  if (select count(*) from public.agreement_clauses where enabled)<>1 or not exists(
    select from public.agreement_clauses where enabled and clause_key='ucr-approved-equipment-lease-20261014'
  ) then raise exception 'Check the active October version.'; end if;
  update private.release_feature_flags set enabled=true,updated_at=now() where feature_key='multi_item_rental_requests';
  if not found then raise exception 'Missing equipment flag.'; end if;
  update private.rental_approval_configuration set configuration_value='invoice_paid',updated_at=now()
    where configuration_key='payment_policy' and configuration_value in ('invoice_paid','unconfigured');
  if not found then raise exception 'Review existing payment policy.'; end if;
  update public.agreement_clauses set enabled=false where enabled;
  update public.agreement_clauses set enabled=true where clause_key='ucr-equipment-20261214'
    and version=3 and body=private.proposed_equipment_lease();
  if not found or (select count(*) from public.agreement_clauses where enabled)<>1 then
    raise exception 'Conflicting exhibit versions.';
  end if;
end $$;
commit;
