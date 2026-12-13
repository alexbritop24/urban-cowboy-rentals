-- Pin calendar casts for new document headers and request summaries only.
-- Keep instants, historical dates and the availability policy intact.
begin;
alter function public.create_rental_request_with_items(jsonb,jsonb) set timezone to 'America/Denver';
alter function public.replace_rental_request_items(uuid,jsonb,jsonb) set timezone to 'America/Denver';
alter function public.create_rental_agreement_for_request(uuid) set timezone to 'America/Denver';
-- Legacy stores use a date, fresh stores may cast that date to timestamptz.
alter function private.create_invoice_for_agreement_transaction(uuid) set timezone to 'America/Denver';
commit;
