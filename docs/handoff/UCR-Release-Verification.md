# Rental desk release verification

**December 14 update.** See [Rental reliability](UCR-Reliability.md) for the current migration sequence, calendar rules and T550 review. It supersedes earlier activation and rehearsal guidance.

**December 13, 2026 · Hold production.** This update supersedes the database, quote and intake alert instructions in the December 12 review. Nothing in this branch authorizes production changes or customer messages.

## Jason's checklist

1. In **Rentals → Filters → Past requests to review**, check any old record with missing equipment against its original agreement and invoice. Keep existing records intact. Have Apex investigate missing history before pricing or following up.
2. For current web requests, check **Booking alert** and Sent mail. Queued means waiting. Accepted means the webhook responded. A failed or overdue alert needs a human check. Call if delivery is uncertain. Use the contact buttons only after checking Sent or speaking with the customer.
3. Preview a quote for two machines with different return dates. Check both quantities, prices and Utah return times. If the saved lines do not add up, the email draft is held. The quote opens in your email app and still requires a manual send.
4. Use **Settings → Price editor** for rates. Confirm lease rates before publishing. A saved price change can block future agreements if the exhibit no longer matches. Previously signed agreements keep their terms.
5. Verify an approved agreement, invoice, external receipt and zero balance before using the paid-in-full rehearsal policy. Test a return and inspection. A recorded receipt does not process a charge or release a deposit.

## Database reconciliation for Apex

Run the read-only inventory in `supabase/operations/rental-desk-preflight.sql` on the intended project. Compare version history, grants, trigger definitions and schema against the baseline on a sanitized staging clone. The observed hosted ledger had 16 entries. The December 13 candidate contained 27 migrations. The October 14 source matched byte for byte, the November 4 non-null test flag was present, and the November 5 draft function marker was present. Those three signals warrant checking the full objects before reconciling history. Do not replay the entire directory or mark versions applied based only on markers.

The December 13 inventory found 11 early-stage requests without item rows. All return dates were in the past. Two records were marked test, three already had agreements, and one lacked an exact active catalog match. Categories overlap. Check individually without bulk repricing, automatic customer messages or changes to signed history. The two test records stay outside the default operational queue.

The hosted item switch was off and the payment rule unconfigured. The receipt and contact procedures, booking alerts and readiness function were absent. Rehearse the five December 12 and three December 13 migrations on isolated staging after reconciliation. Compare function grants and the four Utah calendar settings. Prove the client and database item switches agree, the API exposes the staff-only relationships, and the approved payment policy blocks unpaid releases. A dashboard warning identifies configuration gaps. It cannot configure the database.

## Agreement review

The October version remains active and holds conflicting orders. The proposal is stored disabled under `ucr-bobcat-rates-20261213`. It separates the E35 and T550 from the monthly table. Each uses $280 daily, $1,200 for seven days, $2,000 for 14 days and $2,800 for 28 days. A longer tier can cap a shorter rental without changing its due date. The proposed deposit is $1,000 per machine. Jason and the appropriate reviewer must approve the exact text, billing, deposits, fees and payment policy before activation. Existing Lamar and Hercules review holds remain.

Only the isolated fixture uses `supabase/operations/rehearse-rental-desk.sql`. It requires an explicit disposable-session marker, an empty rental history and the October source. The persistence suite demonstrates its use. It is not a hosted activation script. Leave old drafts under their saved terms and inspect unresolved cases separately. Calendar fixes apply to new database writes. Audit old evening bookings before relying on historical summaries.

## Alert cutover and recovery

- Both booking forms now depend on a database insert trigger and a server worker. Do not publish this frontend alone. Keep the previous compatible pair in place until staging is ready.
- In a protected server scheduler, configure `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `UCR_BOOKING_WEBHOOK_URL`, `UCR_BOOKING_WEBHOOK_KEY` and the default-off `UCR_DISPATCH_ENABLED`. Never expose these server secrets to Vite. The old browser booking webhook setting is unused.
- Before enabling, require n8n to authenticate the shared header, reject legacy unauthenticated traffic, deduplicate the event ID per recipient and record separate provider outcomes. Check the new payload against both mail templates. It omits free-text notes. Retire the old anonymous logger. Disable or isolate old senders and reconcile any queued events from the cutover window first.
- After explicit authorization, schedule `node scripts/booking-alerts.mjs` every minute with dispatch enabled on a controlled staging receiver. Each run claims up to 20 events and stops on an uncertain response. Monitor nonzero exits, scheduler heartbeat, alerts older than five minutes, skipped events and provider failures independently. Keep manual quotes separate.
- Trace one synthetic booking from the database event ID through HTTP acceptance, n8n execution, provider acceptance and a controlled inbox. Test rejection, timeout, repeated event ID and a partial send to one recipient. Do not resend to both recipients after a partial send. A 2xx alone never proves delivery.
- For an unresolved attempt, stop sending and inspect n8n and provider evidence. A trusted operator may use `requeue_booking_alert` only with the exact event and attempt IDs and proof that nothing was sent. Sending attempts must be stale for five minutes. Only three attempts within one hour are allowed. Accepted events cannot be requeued. Use manual reconciliation outside those limits.
- Pause the worker before rollback. Preserve new receipts, alert attempts and agreements. Rehearse restoration of a compatible application/database pair and reconcile intervening writes before reopening intake. A database clone alone does not prove recovery.

## Validation boundaries

Run `npm run check:release` and `CHECK_PDF_TEXT=yes CHROMIUM_PATH=/path/to/chromium python scripts/check-release-browser.py` with synthetic configuration. The browser tests intercept external requests. Local PostgreSQL 17 rehearsal covered 10,080 price comparisons and eight concurrent claims, payment retries and contact attempts. One overlapping agreement succeeded. The competing request was blocked. Customer downloads with a UTC database and Tokyo browser retained May 2–9 for an evening Utah booking. The $1,200 equipment subtotal plus a simulated $1,000 deposit gave $2,200 and zero balance after settlement.

No hosted migration, deployment, payment, provider send or workflow change was performed. Hosted staging was inactive. Require isolated staging, controlled delivery evidence, tested recovery and Jason's witnessed acceptance before release.
