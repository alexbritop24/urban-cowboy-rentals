-- Candidate policy. No backfill or repricing of existing contracts.
begin;
alter table public.rental_requests add column pricing_basis text;
alter table public.rental_request_items add column published_total numeric(12,2);

create function private.exact_rental_price(rates jsonb, starts timestamptz, ends timestamptz)
returns numeric language sql immutable strict set search_path=pg_catalog as $$
  select case when count(*)=1 and min((r->>'price')::numeric)>0
    then min((r->>'price')::numeric) end
  from jsonb_array_elements(rates) r
  where r->>'label'=case extract(epoch from ends-starts)
    when 14400 then '4hr' when 86400 then '1 Day' when 172800 then '2 Days'
    when 604800 then '1 Week' when 1209600 then '2 Weeks'
    when 1814400 then '3 Weeks' when 2419200 then '4 Weeks' end
    and jsonb_typeof(r->'price')='number'
$$;

-- AFTER keeps public intake policies requiring an empty incoming quote intact.
create function private.price_new_request()
returns trigger language plpgsql security definer set search_path=pg_catalog as $$
declare amount numeric;
begin
  select private.exact_rental_price(rate_options,new.pickup_date,new.return_date)
    into amount from private.rental_equipment_catalog
    where equipment_name=new.equipment_requested and rentable and status='active'
    for share;
  update public.rental_requests set quote_amount=amount,
    pricing_basis=case when amount is null then 'review' else 'published' end
    where id=new.id;
  return new;
end $$;
create trigger price_new_request after insert on public.rental_requests
  for each row execute function private.price_new_request();

create function private.price_new_item()
returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin
  if new.end_date<=new.start_date then raise exception 'Return time must follow pickup.'; end if;
  select private.exact_rental_price(rate_options,new.start_date,new.end_date)*new.quantity
    into new.published_total from private.rental_equipment_catalog
    where equipment_id=new.equipment_id and rentable and status='active'
    for share;
  return new;
end $$;
create trigger price_new_item before insert on public.rental_request_items
  for each row execute function private.price_new_item();

-- One summary per request even when a replacement inserts several items.
create function private.roll_up_request_prices()
returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin
  update public.rental_requests r set
    quote_amount=case when s.missing=0 then s.total end,
    pricing_basis=case when s.missing=0 then 'published'
      when s.lines=1 then 'review' else 'item_review' end
  from (select rental_request_id, count(*) as lines,
          count(*)-count(published_total) as missing, sum(published_total) as total
        from public.rental_request_items
        where rental_request_id in (select rental_request_id from inserted_items)
        group by rental_request_id) s
  where r.id=s.rental_request_id;
  return null;
end $$;
create trigger roll_up_request_prices after insert on public.rental_request_items
  referencing new table as inserted_items for each statement
  execute function private.roll_up_request_prices();

-- A single-item phone, walk-in or website request may have only a header.
-- Wait for the intake transaction to finish inserting its explicit items first.
-- Do not create records for historical requests or bypass the rollout switch.
create function private.complete_single_item()
returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin
  if private.is_feature_enabled('multi_item_rental_requests')
    and not exists (select 1 from public.rental_request_items where rental_request_id=new.id)
    and new.return_date>new.pickup_date then
    insert into public.rental_request_items
      (rental_request_id,display_order,equipment_id,equipment_name,start_date,end_date,
       quantity,daily_rate,serial_number)
    select new.id,0,equipment_id,equipment_name,new.pickup_date,new.return_date,
      1,daily_rate,serial_number
    from private.rental_equipment_catalog
    where rentable and status='active' and equipment_name=new.equipment_requested;
  end if;
  return null;
end $$;
create constraint trigger complete_single_item after insert on public.rental_requests
  deferrable initially deferred for each row execute function private.complete_single_item();

-- The existing replacement function used to overwrite the new summary with
-- daily multiplication. Stop on schema drift instead of guessing at a patch.
do $migration$
declare
  src text:=pg_get_functiondef('public.replace_rental_request_items(uuid,jsonb,jsonb)'::regprocedure);
  previous text:=$old$    quote_amount = case
      when preserve_legacy_quote then previous_quote
      else summary_record.estimated_subtotal
    end,$old$;
begin
  if strpos(src,previous)=0 then raise exception 'Unexpected item replacement definition'; end if;
  execute replace(src,previous,'');
end $migration$;

-- SECURITY INVOKER distinguishes client edits from trusted pricing triggers.
create function private.guard_quote_edit()
returns trigger language plpgsql set search_path=pg_catalog as $$
begin
  if new.status is distinct from old.status and new.status in ('quote_sent','deposit_pending')
     and (new.pricing_basis is null or new.pricing_basis not in ('published','manual')) then
    raise exception 'Review and save the equipment price first.';
  end if;
  if current_user in ('anon','authenticated') then
    if new.pricing_basis is distinct from old.pricing_basis or
       (new.equipment_requested,new.pickup_date,new.return_date,new.rental_start_date,new.rental_end_date)
       is distinct from
       (old.equipment_requested,old.pickup_date,old.return_date,old.rental_start_date,old.rental_end_date) then
      raise exception 'Use the item editor to change the priced schedule.';
    end if;
    if new.quote_amount is distinct from old.quote_amount then
      if old.pricing_basis is null or old.pricing_basis in ('published','item_review') or old.status<>'new'
        or exists(select 1 from public.rental_agreements where rental_request_id=old.id and status<>'cancelled') then
        raise exception 'The saved price is locked. Review the existing quote and documents.';
      end if;
      if new.quote_amount is not null and (new.quote_amount<=0 or new.quote_amount>9999999999.99) then
        raise exception 'Enter a positive rental amount.';
      end if;
      new.pricing_basis:=case when new.quote_amount is null then 'review' else 'manual' end;
    end if;
  end if;
  return new;
end $$;
create trigger guard_quote_edit before update on public.rental_requests
 for each row execute function private.guard_quote_edit();

create function private.apply_request_price()
returns trigger language plpgsql security definer set search_path=pg_catalog as $$
declare req public.rental_requests%rowtype;
begin
  select * into strict req from public.rental_requests where id=new.rental_request_id;
  if req.pricing_basis is null or req.pricing_basis not in ('published','manual')
     or coalesce(req.quote_amount,0)<=0 then
    raise exception 'Review and save a positive rental price before creating an agreement.';
  end if;
  if not exists(select 1 from public.rental_request_items where rental_request_id=req.id) then
    raise exception 'Confirm the equipment record before drafting an agreement.';
  end if;
  new.quote_amount:=req.quote_amount;
  new.total_amount:=req.quote_amount+new.deposit_amount+new.delivery_fee+new.tax_amount;
  return new;
end $$;
create trigger apply_request_price before insert on public.rental_agreements
  for each row execute function private.apply_request_price();

create function private.apply_agreement_line_price()
returns trigger language plpgsql security definer set search_path=pg_catalog as $$
declare req public.rental_requests%rowtype;
begin
  select r.* into strict req from public.rental_requests r join public.rental_agreements a
    on a.rental_request_id=r.id where a.id=new.rental_agreement_id;
  if new.rental_request_item_id is null then
    raise exception 'A verified equipment item is required.';
  elsif req.pricing_basis='published' then
    select published_total into strict new.line_total from public.rental_request_items
      where id=new.rental_request_item_id and rental_request_id=req.id;
  else
    if (select count(*) from public.rental_request_items where rental_request_id=req.id)<>1 then
      raise exception 'Review each equipment price before drafting this agreement.';
    end if;
    new.line_total:=req.quote_amount;
  end if;
  if coalesce(new.line_total,0)<=0 or new.end_date<=new.start_date then
    raise exception 'Review the equipment duration and price.';
  end if;
  if new.daily_rate*new.quantity*new.billable_days<>new.line_total then
    new.notes:=concat_ws(' ',case when req.pricing_basis='published'
      then 'Published duration price applies. The line total is the rental charge.'
      else 'Staff quote applies. The line total is the rental charge.' end,new.notes);
  end if;
  return new;
end $$;
create trigger apply_agreement_line_price before insert on public.agreement_items
  for each row execute function private.apply_agreement_line_price();

-- Never accept a previously prepared unreviewed or differently priced draft.
create function private.check_acceptance_price()
returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin
  if new.acceptance_acknowledged and old.acceptance_acknowledged is not true then
    if not exists(select 1 from public.rental_requests r where r.id=new.rental_request_id
      and r.pricing_basis in ('published','manual') and r.quote_amount=new.quote_amount and r.quote_amount>0)
      or new.quote_amount is distinct from
        (select sum(line_total) from public.agreement_items where rental_agreement_id=new.id) then
      raise exception 'The agreement and reviewed quote must match before acceptance.';
    end if;
  end if;
  return new;
end $$;
create trigger check_acceptance_price before update on public.rental_agreements
  for each row execute function private.check_acceptance_price();

-- Retain existing hash, item and summary validation. A non-daily line must
-- match a frozen published line or the sole line on a reviewed quote.
do $migration$
declare
  src text:=pg_get_functiondef('private.create_invoice_for_agreement_transaction(uuid)'::regprocedure);
  previous text:='round(daily_rate * quantity * billable_days, 2) is distinct from round(line_total, 2)';
begin
  if strpos(src,previous)=0 then raise exception 'Unexpected invoice definition'; end if;
  execute replace(src,previous,'('||previous||$extra$
        and not exists (
          select 1 from public.rental_requests r
          where r.id=agreement_record.rental_request_id
            and r.quote_amount=agreement_record.quote_amount and r.quote_amount>0
            and r.pricing_basis in ('published','manual')
            and ((item_count=1 and agreement_items.line_total=r.quote_amount)
              or exists (select 1 from public.rental_request_items i
                where i.id=agreement_items.rental_request_item_id and i.rental_request_id=r.id
                  and i.published_total=agreement_items.line_total))
        ))$extra$);
end $migration$;

revoke all on function private.exact_rental_price(jsonb,timestamptz,timestamptz),
  private.complete_single_item(), private.price_new_request(), private.price_new_item(), private.roll_up_request_prices(),
  private.guard_quote_edit(), private.apply_request_price(), private.apply_agreement_line_price(),
  private.check_acceptance_price() from public,anon,authenticated;
commit;
