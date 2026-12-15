-- Read-only inventory for the November baseline and later. Returns no customer fields.
begin read only;
select
  (select enabled from private.release_feature_flags where feature_key='multi_item_rental_requests') as multi_item_enabled,
  exists(select from pg_trigger where tgrelid='public.rental_requests'::regclass
    and tgname='complete_single_item' and tgenabled in ('O','A') and tgdeferrable and tginitdeferred
    and tgfoid=to_regprocedure('private.complete_single_item()')
    and strpos(pg_get_functiondef(tgfoid),'multi_item_rental_requests')=0) as independent_single_item_trigger,
  to_regprocedure('private.unit_is_held(uuid,text,text,timestamptz,timestamptz)') is not null as unit_hold_rule,
  (select configuration_value from private.rental_approval_configuration where configuration_key='payment_policy') as payment_rule,
  exists(select from public.agreement_clauses where clause_key='ucr-approved-equipment-lease-20261014'
    and version=1 and encode(sha256(convert_to(body,'UTF8')),'hex')=
    'f3f0d057823469faf5abb91d2face3c14fa19f0b4d158bfe57e811130d914be6') as october_source,
  (select count(*) from public.agreement_clauses where enabled) as enabled_clauses,
  exists(select from public.agreement_clauses where enabled and clause_key='ucr-equipment-20261214') as revised_exhibit_active,
  exists(select from information_schema.columns where table_schema='public' and table_name='rental_requests'
    and column_name='is_test_data' and data_type='boolean' and is_nullable='NO') as test_marker,
  strpos(pg_get_functiondef(to_regprocedure('public.create_rental_agreement_for_request(uuid)')),
    '-- draft creation permits pending availability and insurance')>0 as early_draft_marker,
  to_regprocedure('public.post_invoice_payment(uuid,uuid,numeric,text,text,text)') is not null as payment_rpc,
  to_regprocedure('public.confirm_request_contact(uuid,text)') is not null as contact_rpc,
  to_regclass('private.booking_mail') is not null as per_recipient_mail,
  to_regprocedure('public.get_my_document_slots(uuid)') is not null as upload_slots,
  to_regclass('public.booking_alerts') is not null as booking_alerts,
  to_regprocedure('public.get_rental_desk_readiness()') is not null as readiness_rpc,
  (select count(*) from public.rental_requests r where r.status in ('new','quote_sent','deposit_pending')
    and not exists(select from public.rental_request_items i where i.rental_request_id=r.id)) as requests_needing_item_review;
select p.oid::regprocedure as routine, p.prosecdef as definer,
  exists(select from unnest(p.proconfig) v where lower(v)='timezone=america/denver') as utah_calendar,
  has_function_privilege('anon',p.oid,'EXECUTE') as guest_access,
  has_function_privilege('authenticated',p.oid,'EXECUTE') as signed_in_access,
  has_function_privilege('service_role',p.oid,'EXECUTE') as service_access
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname in ('public','private') and p.proname in (
  'create_rental_request_with_items','replace_rental_request_items','create_rental_agreement_for_request',
  'create_invoice_for_agreement_transaction','claim_booking_alert','finish_booking_alert','requeue_booking_alert',
  'claim_booking_mail','finish_booking_mail','requeue_booking_mail',
  'get_my_document_slots','register_customer_rental_document','review_current_insurance',
  'get_rental_desk_readiness','confirm_request_contact','post_invoice_payment')
order by 1;
commit;
