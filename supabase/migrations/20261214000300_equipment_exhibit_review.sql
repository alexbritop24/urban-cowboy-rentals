-- Candidate for owner review ONLY. Preserve both prior sources and every snapshot.
begin;
create function private.proposed_equipment_lease() returns text
language plpgsql stable security definer set search_path=pg_catalog as $$
declare doc jsonb:=private.proposed_bobcat_lease()::jsonb;
begin
 if doc#>>'{blocks,221,title}' is distinct from 'EXHIBIT A'
    or doc#>'{blocks,222,rows,2}' is distinct from '["Bobcat T550","B57T13370"]'::jsonb
    or not exists(select from private.rental_equipment_catalog
      where equipment_id='bobcat-t550-skid-steer' and serial_number='B57T133070') then
   raise exception 'Check the T550 exhibit and catalog against the machine plate.';
 end if;
 return (jsonb_set(doc,'{blocks,222,rows,2,1}','"B57T133070"') ||
   '{"equipmentExhibit":"t550-20261214"}'::jsonb)::text;
end $$;
revoke all on function private.proposed_equipment_lease() from public,anon,authenticated;
insert into public.agreement_clauses(clause_key,title,body,display_order,enabled,category,state_code,version)
 values ('ucr-equipment-20261214','Equipment Lease Agreement',private.proposed_equipment_lease(),
         0,false,'ucr_document_v1','UT',3);

-- Only accept the exact v3 proposal as an alternative to the existing v2 rate exhibit.
do $patch$
declare src text:=pg_get_functiondef('private.hold_disputed_exhibit()'::regprocedure);
 prior text:=$old$if revised and (clause->>'body' is distinct from private.proposed_bobcat_lease()
          or clause->>'version' is distinct from '2' or jsonb_array_length(new.clause_snapshot)<>1) then$old$;
begin
 if strpos(src,prior)=0 then raise exception 'Unexpected exhibit validation rule.'; end if;
 execute replace(src,prior,$new$if revised and (jsonb_array_length(new.clause_snapshot)<>1 or
          case clause->>'version'
            when '2' then clause->>'body' is distinct from private.proposed_bobcat_lease()
            when '3' then clause->>'body' is distinct from private.proposed_equipment_lease()
            else true end) then$new$);
end $patch$;

create function private.check_machine_exhibit(agreement_key uuid, clauses jsonb) returns void
language plpgsql stable security definer set search_path=pg_catalog as $$
declare clause jsonb;
begin
 for clause in select value from jsonb_array_elements(clauses) where value->>'category'='ucr_document_v1' loop
   if (clause->>'body')::jsonb->>'sourceSha256' is distinct from
      '06344564c4b9e69807e970eb4b7fae8dd2e8c77f059220687602718719f3e2ac' then continue; end if;
   if exists(select from public.agreement_items i where i.rental_agreement_id=agreement_key
     and i.equipment_id='bobcat-t550-skid-steer' and (
        i.serial_number is distinct from 'B57T133070'
        or clause->>'version' is distinct from '3'
        or clause->>'body' is distinct from private.proposed_equipment_lease()
        or jsonb_array_length(clauses)<>1)) then
     raise exception 'T550 hold. Verify the serial number and obtain a consistent Exhibit A before signing or release.';
   end if;
 end loop;
end $$;
create function private.guard_machine_exhibit() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare a record;
begin
 if tg_table_name='rental_agreements' then
   perform private.check_machine_exhibit(new.id,new.clause_snapshot);
 else
   for a in select id,clause_snapshot from public.rental_agreements
     where rental_request_id=new.id and status<>'cancelled' loop
     perform private.check_machine_exhibit(a.id,a.clause_snapshot);
   end loop;
 end if;
 return new;
end $$;
revoke all on function private.check_machine_exhibit(uuid,jsonb),private.guard_machine_exhibit()
  from public,anon,authenticated;
create trigger verify_machine_exhibit before update on public.rental_agreements
 for each row when ((new.acceptance_acknowledged and old.acceptance_acknowledged is not true)
   or (new.locked_at is not null and old.locked_at is null))
 execute function private.guard_machine_exhibit();
create trigger verify_machine_exhibit before update on public.rental_requests
 for each row when ((new.approval_status='approved' and old.approval_status<>'approved')
   or (new.status='active_rental' and old.status<>'active_rental'))
 execute function private.guard_machine_exhibit();
commit;
