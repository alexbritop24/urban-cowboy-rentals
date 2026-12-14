import { test } from "node:test";
import assert from "node:assert/strict";
import {
  guideStep,
  buildFleet,
  openBalances,
} from "../../src/utils/operatorTools.ts";
const line = {
  equipment_id: "loader",
  equipment_name: "Track loader",
  serial_number: " demo1 ",
  quantity: 1,
  start_date: "2027-05-01T20:00:00-06:00",
  end_date: "2027-05-03T17:00:00Z",
};
const r = {
  id: "a",
  status: "confirmed",
  approval_status: "approved",
  rental_agreements: [],
  rental_request_items: [line],
};
test("fleet honors agreement dates, separates serials and identifies late units", () => {
  const result = buildFleet(
    [
      r,
      {
        ...r,
        id: "b",
        status: "return_due",
        rental_agreements: [
          {
            status: "signed",
            agreement_items: [{ ...line, serial_number: "demo2" }],
          },
        ],
      },
      {
        ...r,
        id: "c",
        rental_request_items: [{ ...line, serial_number: "DEMO1" }],
      },
    ],
    [],
    Date.parse("2027-05-04T00:00Z"),
  );
  assert.equal(result.machines.length, 2);
  assert.equal(result.machines[0].slots.length, 2);
  assert.equal(result.machines[0].slots[0].start, "2027-05-01");
  assert.equal(result.machines[1].slots[0].state, "Late");
});
test("fleet separates pending requests, cancelled orders and missing item schedules", () => {
  const result = buildFleet(
    [
      { ...r, status: "cancelled", approval_status: "pending" },
      {
        ...r,
        id: "b",
        status: "new",
        approval_status: "pending",
        rental_request_items: [{ ...line, serial_number: null, quantity: 2 }],
      },
      { ...r, id: "c", rental_request_items: [] },
    ],
    [],
    Date.parse("2027-05-04T00:00Z"),
  );
  assert.deepEqual(
    result.review.map((x) => x.id),
    ["c"],
  );
  assert.equal(result.machines[0].slots.length, 1);
  assert.equal(result.machines[0].slots[0].quantity, 2);
  assert.equal(result.machines[0].slots[0].state, "Inquiry");
});
test("balances use unpaid invoice amounts and exclude tests, drafts, voids, settled and unlinked invoices", () => {
  const bill = {
    currency: "USD",
    balance_due: 400.51,
    status: "partially_paid",
    rental_requests: { is_test_data: false },
  };
  const result = openBalances([
    bill,
    { ...bill, status: "issued", balance_due: 0 },
    { ...bill, rental_requests: null },
    { ...bill, rental_requests: { is_test_data: true } },
    ...["paid", "void", "cancelled", "draft"].map((status) => ({
      ...bill,
      status,
    })),
  ]);
  assert.deepEqual(result.entries, [bill]);
  assert.equal(result.review.length, 1);
});
test("guide follows the server checklist and never assumes permission to release", () => {
  const checks = [
    "item_data_complete",
    "initial_availability",
    "driver_license",
    "driver_license_verification",
    "insurance",
    "insurance_verification",
    "acceptance",
    "card_authorization",
    "agreement_final",
    "payment_requirement",
    "final_availability",
  ].map((key) => ({ key, state: "pass" }));
  const all = { rentalRequestId: r.id, checks, approvalState: "approved" };
  assert.equal(guideStep(r, null)[0], "approval");
  assert.equal(
    guideStep(r, { ...all, rentalRequestId: "other" })[0],
    "approval",
  );
  assert.equal(guideStep(r, all)[0], "status");
  for (const [count, step] of [
    [1, "approval"],
    [2, "documents"],
    [6, "agreement"],
    [9, "agreement"],
    [10, "approval"],
  ])
    assert.equal(
      guideStep(r, { ...all, checks: checks.slice(0, count) })[0],
      step,
    );
  assert.equal(
    guideStep(
      { ...r, status: "new", approval_status: "pending" },
      { ...all, approvalState: "pending" },
    )[0],
    "quote",
  );
  for (const status of ["new", "quote_sent", "deposit_pending"])
    assert.match(guideStep({ ...r, status }, all)[1], /Confirm the booking/);
  assert.equal(
    guideStep({ ...r, approval_status: "reversed" }, all)[0],
    "approval",
  );
});

test("fleet distinguishes open paperwork and return inspection from released machines",()=>{
  const draft={...r,status:"new",approval_status:"pending",
    rental_agreements:[{status:"draft",agreement_items:[line]}]};
  const visible=buildFleet([draft,{...r,status:"inspection"},{...r,status:"completed"},
    {...r,approval_status:"reversed"}],[],Date.parse("2027-05-02T00:00Z"));
  assert.deepEqual(visible.machines[0].slots.map(x=>x.state),["Held","Inspection"]);
});
