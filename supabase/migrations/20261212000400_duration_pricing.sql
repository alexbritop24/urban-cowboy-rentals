-- New requests only. Keep old saved totals and the approved lease intact.
begin;
create function private.utah_rental_days(starts timestamptz, ends timestamptz)
returns integer language sql stable strict set search_path=pg_catalog as $$
  select case when ends>starts and isfinite(starts) and isfinite(ends)
    then greatest(1,ceil(extract(epoch from
      ((ends at time zone 'America/Denver')-(starts at time zone 'America/Denver')))/86400))::integer end
$$;

-- The original helper name is retained for both intake triggers.
create or replace function private.exact_rental_price(rates jsonb, starts timestamptz, ends timestamptz)
returns numeric language plpgsql stable strict set search_path=pg_catalog as $$
declare
  days integer := private.utah_rental_days(starts,ends);
  lengths integer[] := array[1,2,7,14,21,28];
  labels text[] := array['1 Day','2 Days','1 Week','2 Weeks','3 Weeks','4 Weeks','4hr'];
  amounts numeric[] := array_fill(null::numeric,array[7]);
  costs numeric[];
  entry jsonb;
  idx integer;
  amount numeric;
begin
  if days is null or days>365 or jsonb_typeof(rates)<>'array' then return null; end if;
  for entry in select value from jsonb_array_elements(rates) loop
    idx:=array_position(labels,entry->>'label');
    if idx is null or amounts[idx] is not null or jsonb_typeof(entry->'price') is distinct from 'number'
      then return null; end if;
    amount:=(entry->>'price')::numeric;
    if amount<=0 or amount>99999999.99 or amount<>round(amount,2) then return null; end if;
    amounts[idx]:=amount;
  end loop;
  if amounts[1] is null then return null; end if;
  costs:=array_fill(null::numeric,array[days+1],array[0]);
  costs[0]:=0;
  for d in 1..days loop
    for j in 1..6 loop
      costs[d]:=least(costs[d],amounts[j]+costs[greatest(0,d-lengths[j])]);
    end loop;
  end loop;
  if ends-starts<=interval '4 hours' then return least(costs[days],amounts[7]); end if;
  return costs[days];
end $$;

create function private.set_agreement_billing_days()
returns trigger language plpgsql set search_path=pg_catalog as $$
begin
  new.billable_days:=private.utah_rental_days(new.start_date,new.end_date);
  return new;
end $$;
-- Fires before apply_agreement_line_price, before the snapshot hash is taken.
create trigger agreement_billing_days before insert on public.agreement_items
  for each row execute function private.set_agreement_billing_days();

-- Block acceptance where the approved October exhibit has a known conflict.
-- These checks apply to new acceptance only. Changing terms requires a
-- separately reviewed document version, never a rewrite of signed history.
create function private.hold_disputed_exhibit()
returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin
  if new.acceptance_acknowledged and old.acceptance_acknowledged is not true
    and exists(select 1 from jsonb_array_elements(new.clause_snapshot) c
      where case when c->>'category'='ucr_document_v1' then
        (c->>'body')::jsonb->>'sourceSha256'='06344564c4b9e69807e970eb4b7fae8dd2e8c77f059220687602718719f3e2ac' else false end)
    and exists(select 1 from public.agreement_items i where i.rental_agreement_id=new.id
       and (i.equipment_id in ('lamar-telescopic-dump-9-ton','hercules-sds-max-demolition-hammer')
          or (i.equipment_id in ('bobcat-t550-skid-steer','bobcat-e35r2-compact-excavator')
              and (i.daily_rate<>280 or i.line_total<>280*i.quantity*i.billable_days)))) then
    raise exception 'Hold for review. The October lease and published charges differ for this equipment.';
  end if;
  return new;
end $$;
create trigger hold_disputed_exhibit before update on public.rental_agreements
  for each row execute function private.hold_disputed_exhibit();
revoke all on function private.utah_rental_days(timestamptz,timestamptz),
  private.set_agreement_billing_days(), private.hold_disputed_exhibit() from public,anon,authenticated;
commit;
