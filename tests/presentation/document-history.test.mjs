import assert from "node:assert/strict";
import test from "node:test";
import {
  billingReport,
  documentHistory,
  documentStatus,
  invoiceSources,
  monthKey,
  searchDocuments,
} from "../../src/utils/documentHistory.ts";
const a = {
  id: "a",
  agreement_number: "UCR-101",
  customer_name: "Test Customer",
  business_name: "Maple",
  equipment_requested: "Roller",
  rental_request_id: "r",
  rental_requests: { is_test_data: false },
  status: "ready",
  locked_at: "2027-05-01",
  acceptance_acknowledged: true,
};
const bill = {
  id: "i",
  invoice_number: "INV-01",
  status: "issued",
  issued_at: "2027-05-01T03:00:00Z",
  total_amount: 100.1,
  balance_due: 0.1,
  currency: "USD",
  invoice_type: "original_rental",
  rental_agreement_id: "a",
};
test("test documents and unverifiable rental links are not mixed into history", () => {
  assert.deepEqual(
    documentHistory([
      a,
      { ...a, rental_requests: null },
      { ...a, rental_request_id: null },
      { ...a, rental_requests: { is_test_data: true } },
    ]),
    { entries: [a], unlinked: 2 },
  );
});
test("document searches combine a status and a literal name, machine or number", () => {
  for (const q of ["ucr-101", " TEST ", "roll", "maple"])
    assert.deepEqual(searchDocuments([a, bill], q, "finalized"), [a]);
  assert.deepEqual(searchDocuments([a, bill], "inv", "issued"), [bill]);
  assert.equal(documentStatus({ ...a, status: "cancelled" }), "cancelled");
  assert.equal(documentStatus({ ...a, locked_at: null }), "accepted");
  assert.deepEqual(searchDocuments([a], "Maple", "draft"), []);
});
test("draft-invoice choices require a finalized accepted agreement with no original invoice", () => {
  assert.deepEqual(
    invoiceSources(
      [
        a,
        { ...a, status: "cancelled" },
        { ...a, locked_at: null },
        { ...a, acceptance_acknowledged: false },
      ],
      [],
    ),
    [a],
  );
  assert.deepEqual(invoiceSources([a], [bill]), []);
  assert.deepEqual(
    invoiceSources([a], [{ ...bill, invoice_type: "credit_note" }]),
    [a],
  );
});
test("monthly invoice totals use Utah issue time and cents, and separate current balances", () => {
  assert.equal(monthKey(Date.parse(bill.issued_at)), "2027-04");
  const next = {
    ...bill,
    status: "partially_paid",
    total_amount: 10.2,
    balance_due: 0.2,
  };
  const report = billingReport(
    [
      bill,
      next,
      { ...bill, issued_at: "2027-05-01T06:00Z" },
      ...["cancelled", "draft", "void"].map((status) => ({ ...bill, status })),
      { ...bill, currency: "CAD" },
      { ...bill, total_amount: null },
      { ...bill, issued_at: null },
      { ...bill, invoice_type: "replacement" },
    ],
    "2027-04",
  );
  assert.deepEqual(report, {
    rows: [bill, next],
    billed: 110.3,
    open: 0.3,
    excluded: 4,
  });
});
