# Urban Cowboy Rentals · Daily desk guide

**Local preview for Jason** · Screens use sample records. Use the steps below during acceptance testing with Apex.

## Start of day

1. Open **Dashboard** and refresh the rental queue. If a warning says some records are missing, check the original bookings before relying on the counts.
2. Select **Overdue** first. Check the return time and whether someone already received the equipment. Follow up with the renter if needed. A late label never charges a fee.
3. Select **Starting today**. Review the pickup or delivery arrangement, documents, payment, approval and any changes to availability. A scheduled rental still needs a valid approval before release.
4. Select **Due today**. Confirm the return plan. A late return can also be due today. The counts overlap.
5. Select **New requests**. Check availability, price, and contact history. Use **Filters → All tasks → Check contact** to catch missed follow-ups. A saved quote does not mean an email went out.

## Run the week

Select a day to see starts and final returns for scheduled and active rentals. Use the arrows to move seven days and **Today** to come back. Select a name in the daily schedule to open the rental. Times are local to Utah. If you see **Time TBD**, confirm the time with the customer. On a phone, use **Menu** to switch between views. For multi-item orders, open the rental for each item's own dates. The schedule shows the first start and last return of the entire order. It does not establish individual machine availability.

Use **New rental** for calls and walk-ins. Select **Filters** for stage, task, payment or priority. Use **New**, **Quoted**, **Booked**, **On rent**, **Returned** or **Closed**. Closed includes completed and cancelled rentals. Overdue rentals stay under **On rent**. Search by customer, phone or equipment. Select a row to open it. Selecting a count or a day resets other filters. Use **Clear filters** to return to the full list.

## Find or create a document

1. Select **Rental agreements** or **Invoices**. Search by number, customer, business, or equipment. Pick a status to narrow the list. Choose **Open** for details, the download arrow for a PDF, or the printer to open a printable PDF. If pop-ups are blocked, download the PDF and print the saved file.
2. Choose **New agreement** to find an existing request. Select **Review rental** if availability or insurance still needs attention. Choose **Create agreement** only after confirming the renter, dates, equipment and price. Resolve any lease warning before signing. Record acceptance and complete the document checks before finalizing.
3. Choose **New invoice** to see finalized agreements without an original invoice. Select **Create draft invoice**, verify charges, then issue it from the invoice page. For an existing invoice, search its number in **Invoices**. Recording a settled payment is separate from collecting it.
4. If a list fails to load or warns of missing links, refresh and check the underlying rental before acting. Test records are excluded from normal lists. A blocked PDF requires review of the saved document.

## Check or change prices

Use **Equipment** to check published prices. In **Settings → Price editor**, select a machine and edit its rates. Expand **Preview prices before publishing** to check common durations. Switching equipment retains pending edits while the editor stays open. Publish each machine separately before leaving Settings. Confirm the published prices in **Equipment**. Existing agreements and invoices keep their saved amounts.

## Monthly billing

In **Reports**, choose an issue month. The summary covers original USD rental invoices issued that month in Utah, including deposits. It excludes drafts, cancellations, voids and adjustments. Still outstanding is the current balance on those invoices. Filters narrow the list below the totals. Use receipts for cash reconciliation.

## End of day

Compare actual pickups and returns with the recorded statuses. Check each settled payment against the external receipt and issued invoice. The quote displayed in Rentals is the equipment estimate and may differ from the outstanding balance. Record returns before completing a rental. If the contract disagrees with the quote, stop before signing and flag it for review.

## Acceptance exercise

With sample records, find a late rental, identify tomorrow's first starts, locate an unpaid quote, open a customer record and preview a pricing change without publishing. Repeat on a phone. Record any step where help was needed. Apex should verify these tasks with Jason before release.

## Fleet calendar

Use **Fleet calendar** to look up a machine by name or serial. Select an occupied day, then open the linked record. Where available, the calendar uses the agreement equipment schedule. Otherwise it uses request items. Multiple active agreements and missing schedules need manual review. A record without a serial is grouped by equipment type, so check quantities and actual stock before committing. Idle equipment comes from the catalog and may have no individual unit identification.

- **Inquiry** leaves the machine available. A quote alone does too. Create a draft agreement only when you intend to hold the equipment. Review old drafts each morning. Holds do not expire automatically.
- **Held** means an open agreement is blocking those dates. **Booked** means the schedule is reserved. Confirm approval before handing over equipment. If the customer backs out before pickup, reverse any approval and record cancellation.
- **Late** or **Inspection** keeps equipment unavailable. Record the return, inspect every machine, reconcile charges and then complete the rental. Once equipment leaves the yard, use the return process.
- **Overlap** means commitments share a day. An inquiry alone does not cause this warning. Refresh and check availability before promising a date. A blank cell is no guarantee. Test records are hidden here and can still cause a conflict.

Use Utah dates. For an open booking due back Wednesday, offer Thursday at the earliest. If the machine is late or still needs inspection, wait for completion. For the T550, stop if the serial on the machine, schedule and Exhibit A do not all match.

## Guided processing

Start in **Overview**. On a phone, tap the section name to switch views.

1. Check the customer, dates and equipment. Open **Customer contact** to record a call or Sent mail check. If you see a hold, open **Details** and contact support before releasing equipment.
2. Open **Approval** to check availability. In **Quote**, review the email and check Sent mail first. Choose **Mark quote sent** only after sending it.
3. In **Documents**, upload the license and insurance. Review each file after upload. In **Billing**, open or create the agreement and access the invoice once finalized.
4. Go back to **Approval**. Finish the items shown. Expand **All checks** to see the reasons. The system rechecks availability on approval. Stop if the checks cannot load.
5. Return to **Overview** to confirm the booking. Record handoff when the customer receives the equipment. Record return when you have it back. Inspect the equipment and settle charges before closing. Use **Update rental** for other actions such as scheduling or cancellation. **Staff notes & details** shows the precise activity and staff fields.

## Outstanding balances

Select **Payments & balances**, refresh and choose **Past due** to prioritize collections. The amounts come from issued, partially paid or overdue USD invoices with a positive balance. The view treats an invoice as past due after its Utah due date or when marked overdue. It excludes drafts, cancelled, voided, settled and test records. Unlinked or unsupported invoices require separate review. Check the invoice against the external receipt before recording payment. No reminders or charges are triggered by opening this page.

## Additional acceptance checks

- Find two overlapping requests and confirm which one has approval. Check an order containing different item schedules.
- Start a synthetic rental and use the suggested steps through the approval checklist. Confirm the link alone cannot approve or release equipment.
- Compare a partially paid invoice against its balance, search by invoice number, then verify a settled invoice drops off after refresh.
- Repeat the above on Jason's phone. Verify live access permissions and query results in hosted staging before handoff.
