# Booking email and customer uploads · December 15 preview

## What Jason sees

Open the rental, then **Customer contact → Alert details**. Check the customer and staff results separately. Gmail acceptance means a provider message ID was recorded. If a result is uncertain, compare Sent mail with the event reference and call the renter if necessary. Do not send the same message to both people again. A booking email acknowledges an inquiry. It does not reserve equipment or send a quote.

Use **Review documents** to check the current file. Ask for a replacement if necessary. An upload alone never approves the rental. If the portal is closed, arrange staff review using the established private process.

## Apex setup

The December 14 rehearsal was rolled back. Verify actual migration history on each target. Do not apply a combined staging migration to production. Run the read-only inventory in `supabase/operations/rental-desk-preflight.sql`. Confirm the portal, insurance review and single-item prerequisites before testing uploads. Match the application and database release. Leave both real sends and public uploads off until separately authorized.

### Email worker

1. Pause all senders during cutover. Check for open attempts and reconcile existing bookings manually. Apply `20261215000100_booking_mail.sql` only after the December 14 prerequisites. Existing combined events retain their history and acquire no recipients. The old dispatch RPCs lose service-role access. Roll back by pausing the worker and preserving the attempt ledger. Never resume the old sender against the new queue.
2. The app owns website receipt emails only. Remove legacy browser webhook traffic and isolate both existing n8n entry points before switching. They previously answered immediately and accepted unauthenticated requests. Check that callbacks, saved URLs and old clients cannot initiate parallel sends. Published status routes, SMS and reminders need independent verification. Keep quote delivery manual.
3. Configure only a trusted server job with `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `UCR_GMAIL_CLIENT_ID`, `UCR_GMAIL_CLIENT_SECRET`, `UCR_GMAIL_REFRESH_TOKEN`, `UCR_GMAIL_FROM`, `UCR_STAFF_EMAIL`. Use a dedicated Gmail account with send-only OAuth and a verified sender. No browser secrets. The transport requires both `UCR_MAIL_TRANSPORT=gmail-v1` and `UCR_DISPATCH_ENABLED=true`. Run `node scripts/booking-alerts.mjs` once per minute only after approval, with monitoring for scheduler heartbeat, nonzero exit and pending attempts older than five minutes. Each run handles up to 20 recipients. Verify intake abuse limits before enabling automatic customer replies.
4. Before the first controlled send, confirm both inboxes are test addresses and no other records can be claimed. Do not put real addresses or identification files into staging. Verify staff and customer Gmail IDs separately, then check each inbox. The app has no final-delivery or bounce feed. A lost response or failed database write requires reconciliation. Check Sent by event reference and recipient. Only after proving no send may a trusted operator call `requeue_booking_mail(previous_attempt, true)` for that recipient. Maximum three attempts, within one hour of creation. Stuck sends must be five minutes old. Events older than an hour, marked tests, changed stages and recorded contacts are skipped at claim time. A contact check cannot cancel a send already in progress.
5. Review both histories using the private query below, under a database operator role. Never return the result to a browser. Retain the original attempt evidence when reconciling.

```sql
select event_id, audience, attempt_id, started_at, finished_at,
       http_status, gmail_id, verified_unsent_at
from private.booking_mail_attempts
where event_id = $1
order by started_at;
```

### Upload service

Follow [customer portal acceptance](customer-portal-and-reporting.md). Both server and browser switches default to closed. The staging function has JWT verification enabled and checks confirmed ownership. The scanner requires HTTPS, a bearer secret and a completed HTTP 200 response with a clean verdict. Keep the server switch off if review fails. Remove no object after an ambiguous registration. The scanner and authorized test inboxes are external dependencies.

### Jason's witnessed test

Use an isolated demo with sample documents. Have Jason find a submitted inquiry, review the schedule in Utah time, check each email outcome, quote, reject and accept a replacement, verify the agreement and invoice, record a simulated receipt once, approve and release, inspect the return and close it. Confirm one lifetime and one annual completion and a repeat request with fresh dates. Test an overlapping draft and an uncertain notification. Record any assistance needed. Test-marked rentals are excluded from real counts and delivery, so use a disposable synthetic database when measuring count changes. Do not activate lease terms or choose a live payment policy as part of this test.
