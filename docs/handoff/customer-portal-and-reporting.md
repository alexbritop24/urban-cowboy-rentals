# Customer accounts and rental totals

**December 14 update.** See [Rental reliability](UCR-Reliability.md) for the current migration sequence, calendar rules and T550 review. It supersedes earlier activation and rehearsal guidance.

Preview instructions for the release candidate. The hosted database, upload service and website need a coordinated release.

## For Jason

- **Dashboard** shows completed rentals in Utah time. The current year compares January 1 through today with the same dates last year. Choose an earlier year for a full calendar year. Volume alone cannot measure profit.
- **Lifetime rentals** counts one completed rental per request, even with several machines. Test records, open requests, returned equipment awaiting inspection and cancellations are excluded. A missing completion event uses the scheduled return day and the report flags the estimate. Missing or future dates count only toward lifetime.
- **Customers** shows the total per linked account or unlinked contact. The figure covers all recorded completions for that identity even if the queue is truncated. Never combine accounts based on similar names. For an earlier guest or phone booking, verify identity and all the records in the contact group before linking it to a confirmed account.
- **Review documents** filters the queue to rentals with a file to check. Choose the row, open the current file, check that it belongs to this customer and is valid for this rental, then verify or reject. Enter the issuing state for a license and record a reason for rejection. Notes are private. A customer sees a replacement prompt. Call if they need a specific correction. No message is sent automatically.
- Refresh rentals if a customer has just submitted a file. If the list is incomplete, check for an omitted-record warning and ask support before concluding the queue is clear. Keep the existing staff upload option for assisted bookings. A file review never gives permission to release equipment by itself.

## For the renter

Open **My account** and verify your email. Save your name, phone and optional legal business name in **My profile**. Your account email fills in automatically. You can edit a request without changing past paperwork. Guests can still request equipment.

Choose **Rent again** on a completed rental to start a fresh request. Check the current rate, select new dates, confirm pickup or delivery and review the terms. If an item is no longer listed or the current form cannot represent the whole order, select equipment again.

When the quote is marked sent or a deposit is pending, check **My documents** for your Utah license and proof of insurance. If uploads are enabled, use a current PDF, JPG or PNG up to 10 MB. Replace a rejected file from the same screen. The file stays with this rental. Check **Agreements & invoices** for finalized agreements and issued invoices.

## Rollout and recovery for Apex

1. Use a separate staging project with synthetic data and a verified restore point. Check migrations in order through `20261214000300_equipment_exhibit_review.sql`, including the December prerequisites. Rehearse the guarded insurance RPC and frontend together. This migration removes authenticated execution of the old unversioned insurance review. A stale client will fail that action and must be refreshed.
2. Keep the rental-documents bucket private. Configure the new function `customer-rental-documents` with JWT verification. It uses the existing Supabase function secrets and an approved private HTTPS scanner configured by `CUSTOMER_DOCUMENT_SCAN_URL` and `CUSTOMER_DOCUMENT_SCAN_TOKEN`. The scanner receives binary POSTs with bearer authorization, without customer contact fields, and must return HTTP 200 JSON with clean set to true within 15 seconds. No redirects. Verify provider retention, logs, abuse limits, access, deletion policy and privacy notice before collecting real IDs. The client flag alone cannot restrict direct API access.
3. The service defaults to closed. In isolated staging configure the approved HTTPS scanner and set the server secret `CUSTOMER_DOCUMENT_UPLOADS_ENABLED=true` for synthetic testing. Test the scanner from staging, including a rejected scan, auth failure, timeout, multipart content length and safe storage cleanup. Check two distinct confirmed accounts and an unconfirmed account. Test duplicate submissions, denial after approval and cancellation, a staff rejection, a replacement, a stale review and successful fresh review. Confirm that switching accounts clears prefill and cannot expose another history. Verify a real confirmation and recovery round trip using authorized test inboxes.
4. Only after those checks enable `VITE_ENABLE_CUSTOMER_DOCUMENT_UPLOADS=true` for the intended build. Multi-item intake retains its own rollout switch. Confirm current and prior year figures against known completions, including a year boundary. Confirm the owner can operate without help. Obtain release approval before production changes.
5. To stop intake, disable the upload endpoint or remove its scanner token and turn the frontend upload flag off. Preserve all existing files and review records. On a cleanup or reconciliation alert, compare private storage objects with registered document paths, check for an in-flight transaction and investigate any orphan before removal. Never delete ambiguous uploads or revert to the old unversioned review while customers can replace files.

## Local validation

Use Node 24 and installed dependencies. Run `npm run check:release` with synthetic Vite configuration. Run `python scripts/check-customer-browser.py` and `python scripts/check-release-browser.py` with Playwright and `CHROMIUM_PATH` set to a local Chromium executable. The browser fixtures and scanner stub are isolated. No live provider delivery or hosted deployment is asserted.
