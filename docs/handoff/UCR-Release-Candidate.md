# Urban Cowboy Rentals | Release candidate review

> December 13 update — See [release verification](UCR-Release-Verification.md) for the latest rollout gates and notification changes.

**December 12, 2026 · Apex Fusion Studios · Local only · Hold production**

Base `6daf113` · Implementation through `f655ae2` · Local branch `fix/r1-release-safeguards`

## Jason's workflow

1. Check the new request in Rentals. The queue shows a saved equipment subtotal or **Needs price review**. Select that filter under **Filters → All tasks** to find exceptions.
2. For the T550 at seven Utah days, the current fixture gives **$1,200**. Review the scheduled times and availability, then preview and send the quote once from your email app. Mark Quote sent only after sending. Changing status does not email the customer.
3. For one item without a usable published schedule, enter a positive agreed subtotal and save. For multiple items with a missing price, hold the quote for item-by-item review. The candidate does not allocate an arbitrary total across equipment. Resaving an editable schedule uses current catalog prices and resets availability review.
4. The saved subtotal travels into the agreement. Add any applicable deposit, delivery charge and tax before acceptance. Review the actual charge and the pricing note on the equipment schedule. The daily rate is a reference when a duration price applies.
5. Verify the required documents, authorization evidence and availability. Finalize and issue the invoice. Saving a payment link only stores it. Share a verified link separately.
6. Record money only after checking the external receipt. Choose the same payment method every time for that receipt. Enter its reference for all noncash payments. If a save is uncertain, refresh and reconcile against payment history. Never make a new cash entry just to retry a save.
7. Confirm formal approval before release. Record pickup or delivery, active rental, return and completion in order. Reverse approval before a pre-release cancellation. Stop and escalate corrections to active rentals or settled payments.
8. In Rentals, choose **Filters → All tasks → Check contact**. Check Sent for the matching request before sending anything. If uncertain, call. Record a verified Sent mail check or a conversation once. These actions send nothing. A Sent message could still bounce. A contact check is independent of the quote and approval. The filter covers loaded website requests in new, quote sent or deposit pending status. A missing contact history may make an older request reappear.
9. In **Settings → Price editor**, open **Preview prices before publishing**. Try a day-rate change and verify the two-day and weekly amounts before saving. Check the lease separately. Publishing is a real change in a live environment.
10. **Recorded** means a business action committed. **Unverified** marks prior log entries. Neither proves that a message reached the customer. Check the request queue directly until inbox delivery is demonstrated.

## Decisions before rollout

| Decision | Candidate assumption | Owner |
|---|---|---|
| Billing periods | Use the least expensive combination of available day and week rates that covers the booked duration, through 365 days. A final partial Utah day rounds up. A single four-hour rate can apply to the entire booking through four elapsed hours if cheaper. No extensions, hourly stacking or implied extra use. | Apex recommendation |
| Quote and charges | Saving a published price freezes it for that schedule. A single unmatched line can be priced by staff. Fees, taxes and deposits remain separate and require confirmation. | Jason and relevant advisers |
| Settlement and approval | Deposit status follows cumulative payments up to the deposit requirement. The test uses full invoice settlement for approval. No production policy was selected. Payment recording does not charge Square. | Jason |
| Communications | Staff owns manual quote and payment-link delivery for now. The candidate removes automatic admin status sends. The existing intake webhook remains a separate, unverified path. Keep automated quote delivery off until exactly one owner is selected and demonstrated. | Jason and Apex |

## Pricing and document decisions

| T550 days | Equipment subtotal |
|---|---:|
| 1 | $280 |
| 2 | $560 |
| 3 | $840 |
| 4 | $1,120 |
| 5–7 | $1,200 |
| 8 | $1,480 |
| 14 | $2,000 |
| 17–28 | $2,800 |

The weekly ceiling begins on day five. The four-week ceiling actually starts on day 17 because $2,000 plus three days exceeds $2,800. This intentionally reduces some longer quotes. Review margin before rollout. The Switchback four-hour rate of $150 is above the $130 daily price, so the estimate uses $130. Correct the displayed schedule before release.

Exhibit C in the October snapshot lists both Bobcats at $1,400 weekly. The catalog uses $1,200. Lamar lists $150 daily and $800 weekly in the exhibit versus $175 and $900 in the catalog. Hercules advertises a $100 deposit while the exhibit suggests $200. The local hold covers Lamar, Hercules and Bobcat lines deviating from $280 daily arithmetic under that snapshot. It blocks new acceptance and removes draft actions on the agreement page. It is a targeted safeguard. It cannot detect every future catalog edit, block all alternate document exports or resolve older drafts. Do not distribute conflicting drafts. Keep accepted documents unchanged.

Use a new reviewed lease version with a per-rental schedule. Suggested business wording for professional review follows.

> The equipment schedule attached to this agreement lists the booked pickup and return times, rental charges and any security deposit for this rental. A lower package price does not extend the return time. The signed schedule controls the quoted charges for the stated period. Changes require a separate documented agreement.

Reconcile section 10.1, settlement language and Exhibit C together. Confirm extensions, late returns, taxes, deposit collection and refund handling separately. The deposit button uses October suggestions per unit for both Bobcats ($1,000), Lamar and RawMaxx 24 ($250), Wacker ($500), Central ($200) and Kobalt ($50). It saves only on selection. For an unrecognized item or document version, review the full deposit manually. A replacement lease requires updated mappings and regression tests.

## What the candidate covers

| Audit issue | Local evidence | Remaining release test |
|---|---|---|
| 01 · Private logs | Anonymous and ordinary account access restricted, staff history excludes message bodies, current activity is written by database triggers. | Reconcile live column grants and policies. Replace the anonymous n8n logging step before migration. Verify staff-only reads and one trusted booking event. |
| 02 · Repeated receipts | On $955, replaying $400 with the same key and with a second key and identical Square reference leaves $555. Mismatched details fail. Separate cash payments work. | Repeat concurrency on hosted staging. Review existing duplicates, changed payment methods, cash across devices and corrections. |
| 03 · Release transitions | Pending completion and release rejected. Reversal blocks release until reapproval. Failed UI save keeps original state. | Witness real role behavior, concurrent operators and the physical return procedure. |
| 04 · Ledger | Payment and deposit summaries follow issued invoice activity. A link edit leaves balances intact. | Reconcile older requests individually. Verify deposit allocation, voids, refunds and adjustments with the owner. |
| 05 · Rate consistency | T550 seven-day request remains $1,200 after a synthetic catalog change, with synthetic terms through agreement, acceptance and invoice. Separate PDF fixtures show $1,200. Two-week T550 plus two four-hour trailer units totals $2,260. | Confirm thresholds and exceptions. Inspect old documents and calendar boundaries on staging. No blanket backfill. |
| 12, 19, 20 · Partial follow-up | Single-item availability errors stop submission. Bounded test workers, broader test discovery, named controls, focus outline, queue contrast and an unknown-route recovery page. | Duplicate public inquiries can still occur. Verify on actual devices, add CI and repeat using the pinned runtime. |

## Local verification

Run from the repository root with synthetic configuration only. The Python smoke test requires Playwright and Chromium. It builds both flag variants, intercepts browser traffic and uses synthetic data. Set CHROMIUM_PATH if needed.

```sh
export VITE_SUPABASE_URL=http://127.0.0.1:7999
export VITE_SUPABASE_ANON_KEY=synthetic-only
export VITE_N8N_AUTOMATION_WEBHOOK_URL=''
export VITE_N8N_RENTAL_REQUEST_WEBHOOK=''
export VITE_ENABLE_MULTI_ITEM_RENTAL_REQUESTS=false
npm ci --ignore-scripts --no-audit --no-fund
npm run check:release
python scripts/check-release-browser.py
```

- Node 24.24.0 and npm 11.21.3 were available. The repository pins Node 22.23.1. The offline install lacked a cached dependency. A normal clean install succeeded with 261 packages.
- The release check runs the domain graph, ESLint, TypeScript project build, Vite, SEO generation and discovered tests. All 100 tests passed in 96.95 seconds with no skips. The graph covered 48 domain files with no cycles. Vite warned about bundle size and ineffective dynamic imports.
- PGlite and isolated PostgreSQL 17.12 exercised all 24 migrations against synthetic Auth and Storage structures. The weekly acceptance success uses synthetic terms. A separate October fixture with the actual exhibit correctly stopped acceptance. Neither establishes hosted behavior.
- PostgreSQL matched the application for 10,080 comparisons across 12 catalog items at hours 1 through 840 starting January 1, 2027. Separate app tests covered spring and fall clock changes. Eight independent clients reused a single $400 synthetic receipt on a $1,200 invoice, leaving $800. After a synthetic cash entry and approval, the balance remained zero on a database clone. Eight simultaneous contact checks returned one record. Only one overlapping draft succeeded. The clone is not evidence of backup restoration.
- Both 375-pixel Playwright scenarios used intercepted traffic. Staff checks included contact filtering, contact recording, unsaved rate preview, failed status write and overflow. Booking checks covered single and multiple items. A complete physical device run and witnessed owner trial remain outstanding.
- Earlier PDF fixture renders used synthetic snapshots. No real acceptance, financial transaction, external message or identity verification occurred.

## Hosted work still outstanding

The validation project was inactive. Supabase refused restoration because both free slots were occupied. No active project was displaced. A separate staging slot or explicitly authorized plan change is required for hosted tests. The local database was stopped.

The last traced November 18 execution (112) stopped on the first Gmail step. After secure sign-in on December 12, Railway-hosted n8n showed both New Rental Request Notification and Automation Router as Published. Both execution views returned “No executions found.” No retention conclusion is possible. The credential list showed two Gmail OAuth entries last updated five months ago and one Twilio entry seven months ago. Listings do not prove current authorization. No provider connection was changed or tested by sending. The connected mailbox returned no matching Sent messages after November 18 for the brand or domain combined with rental request or booking confirmation. It may be a different mailbox. This does not establish failure or delivery. Keep manual quotes under one staff owner. If automation is authorized later, have the app persist a unique request, event, recipient and quote revision, with n8n as the sole automated sender. Deduplicate before provider submission. Reconcile uncertain sends before retry. Track dispatch, webhook response, execution, Gmail acceptance and controlled inbox receipt separately.

## Deployment hold and recovery

1. Reconcile the previously observed 16/19 hosted migration ledger against the old baseline before introducing the five candidate migrations. Inspect definitions and grants on a sanitized staging copy. The pricing migration stops on unexpected function text. Never mark a version applied from its name alone.
2. Prepare a compatible staging client, trusted activity logger and tested restore point. Preserve historical records. Review any old unaccepted drafts without a pricing basis separately. New drafts require a linked equipment item. With the item gate off, header-only requests cannot open a new draft. This is a release blocker.
3. Rehearse the five migrations in timestamp order on staging only after authorization. The old payment RPC loses client access. Old clients and anonymous workflow writers are incompatible. Confirm both rollout flags and approval configuration in staging and test concurrent receipts, conflicts, role isolation and historical documents. No switch is changed by applying this patch to source.
4. For booking messages, trace one synthetic event through dispatch, acceptance, n8n execution, provider acceptance and delivery. Test a failure and a safe retry. Do not infer delivery from the dashboard. Resolve the prior Gmail failure before relying on alerts.
5. Stop on a mismatch, failed authorization, duplicate receipt or delivery uncertainty. Suspend affected writes and preserve evidence. Restore the compatible application and database pair in rehearsal or apply a reviewed forward correction. Never reopen public logging or discard post-cutover financial records to recover.
6. Require separate release authorization, recovery evidence and witnessed owner acceptance. The other issues in the full audit remain open unless independently cleared. No push, deployment, production migration, live workflow change or send is included.
