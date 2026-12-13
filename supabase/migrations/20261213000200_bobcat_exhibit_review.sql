-- Build an INACTIVE proposal from the repository's exact October version.
-- Never modify enabled clauses, accepted agreements, or invoices.
begin;
create function private.proposed_bobcat_lease() returns text
language plpgsql stable set search_path=pg_catalog as $$
declare
  doc jsonb;
  terms jsonb;
begin
  select body::jsonb into doc from public.agreement_clauses
    where clause_key='ucr-approved-equipment-lease-20261014' and version=1
    and encode(sha256(convert_to(body,'UTF8')),'hex')='f3f0d057823469faf5abb91d2face3c14fa19f0b4d158bfe57e811130d914be6'
    limit 1;
  if doc is null or doc#>>'{blocks,225,title}' is distinct from 'EXHIBIT C' then
    raise exception 'Reconcile the October lease source before preparing a revision.';
  end if;
  terms:=doc#>'{blocks,226}';
  terms:=jsonb_set(terms,'{rows}',(terms->'rows')-2-1);
  doc:=jsonb_set(doc,'{blocks,226}',terms);
  doc:=jsonb_insert(doc,'{blocks,226}',jsonb_build_object('kind','paragraph','text',
    'Bobcat E35 and T550 only. Each machine is $280.00 per day, $1,200.00 per 7 days, $2,000.00 per 14 days or $2,800.00 per 28 days. The suggested security deposit is $1,000.00 per machine. A day runs to the same local time in Utah on the next day. Partial days round up. The lowest combination covering the rental applies without extending the return deadline. The following table covers other equipment.'));
  return ((doc-'approvalDate') || jsonb_build_object('rateExhibit','bobcat-20261213'))::text;
end $$;
revoke all on function private.proposed_bobcat_lease() from public,anon,authenticated;
insert into public.agreement_clauses(clause_key,title,body,display_order,enabled,category,state_code,version)
values ('ucr-bobcat-rates-20261213','Equipment Lease Agreement',private.proposed_bobcat_lease(),
  0,false,'ucr_document_v1','UT',2);

-- A revision marker alone must never relax the original acceptance hold.
create or replace function private.hold_disputed_exhibit()
returns trigger language plpgsql security definer set search_path=pg_catalog as $$
declare
  clause jsonb;
  revised boolean;
  rates constant jsonb := '[{"label":"1 Day","price":280},{"label":"1 Week","price":1200},{"label":"2 Weeks","price":2000},{"label":"4 Weeks","price":2800}]';
begin
  if new.acceptance_acknowledged and old.acceptance_acknowledged is not true then
    for clause in select value from jsonb_array_elements(new.clause_snapshot)
        where value->>'category'='ucr_document_v1' loop
      if (clause->>'body')::jsonb->>'sourceSha256' is distinct from
        '06344564c4b9e69807e970eb4b7fae8dd2e8c77f059220687602718719f3e2ac' then continue; end if;
      revised:=coalesce((clause->>'body')::jsonb->>'rateExhibit'='bobcat-20261213',false);
      if revised and (clause->>'body' is distinct from private.proposed_bobcat_lease()
          or clause->>'version' is distinct from '2' or jsonb_array_length(new.clause_snapshot)<>1) then
        raise exception 'Unrecognized rate exhibit. Review the agreement.';
      end if;
      if exists(select from public.agreement_items i where i.rental_agreement_id=new.id and (
        i.equipment_id in ('lamar-telescopic-dump-9-ton','hercules-sds-max-demolition-hammer')
        or (i.equipment_id in ('bobcat-t550-skid-steer','bobcat-e35r2-compact-excavator')
        and (i.daily_rate<>280 or i.line_total is distinct from i.quantity *
          case when revised then private.exact_rental_price(rates,i.start_date,i.end_date)
            else 280*i.billable_days end)))) then
        if revised then raise exception 'Hold for review. Saved charges differ from the revised lease.'; end if;
        raise exception 'Hold for review. The October lease and published charges differ for this equipment.';
      end if;
    end loop;
  end if;
  return new;
end $$;
commit;
