import assert from "node:assert/strict";
import test from "node:test";
import {
  rentalStages,
  rentalStage,
  stageLabel,
  dailyAgenda,
  localDay,
  nextAction,
  schedule,
  shiftDay,
} from "../../src/utils/rentalDesk.ts";

const now = Date.parse("2026-12-13T02:00:00Z");
const row = {
  status: "active_rental",
  pickup_date: "2026-12-12T18:00:00Z",
  return_date: "2026-12-13T01:00:00Z",
};
test("Utah clock keeps due and late returns distinct across midnight UTC", () => {
  assert.equal(localDay(row.return_date), "2026-12-12");
  assert.equal(schedule(row, now).returns, true);
  assert.equal(schedule(row, now).late, true);
  assert.equal(schedule(row, Date.parse(row.return_date)).late, false);
  assert.equal(
    schedule({ ...row, return_date: "2026-12-12" }, now).late,
    false,
  );
  assert.equal(nextAction(row, now), "Follow up on return");
  assert.equal(shiftDay("2026-12-31", 1), "2027-01-01");
});
test("only reserved and checked-out rentals affect the daily schedule", () => {
  for (const status of [
    "new",
    "cancelled",
    "completed",
    "returned",
    "inspection",
    "quote_sent",
  ]) {
    const result = schedule({ ...row, status }, now);
    assert.ok(!result.starts && !result.returns && !result.out && !result.late);
  }
  assert.equal(
    schedule({ ...row, status: "pickup_scheduled" }, now).starts,
    true,
  );
  assert.equal(
    nextAction(
      { ...row, status: "confirmed", approval_status: "reversed" },
      now,
    ),
    "Review approval",
  );
  assert.equal(
    nextAction({ ...row, status: "new", availability_status: "conflict" }, now),
    "Resolve conflict",
  );
});
test("server availability enables quote review only with a usable price", () => {
  const draft = {
    status: "new",
    availability_status: "available",
    pricing_basis: "published",
    quote_amount: 1200,
  };
  assert.equal(nextAction(draft, now), "Review quote");
  assert.equal(
    nextAction({ ...draft, quote_amount: null }, now),
    "Needs price review",
  );
  assert.equal(
    nextAction({ ...draft, availability_status: "pending_review" }, now),
    "Check availability",
  );
});

test("agenda converts timed events to Utah, sorts them and puts date-only items last", () => {
  const pickup = {
    ...row,
    id: "a",
    status: "confirmed",
    fulfillment_type: "Pickup",
  };
  const dateOnly = {
    ...pickup,
    id: "b",
    pickup_date: "2026-12-12",
    return_date: "2026-12-14",
  };
  const entries = dailyAgenda(
    [dateOnly, pickup, { ...pickup, id: "c", status: "cancelled" }],
    "2026-12-12",
    now,
  );
  assert.deepEqual(
    entries.map((e) => [e.request.id, e.label, e.time]),
    [
      ["a", "Pickup", "11:00 AM"],
      ["a", "Return", "6:00 PM"],
      ["b", "Pickup", "Time TBD"],
    ],
  );
  assert.equal(dailyAgenda([row], "2026-12-13", now).length, 0);
});

test("all 13 rental states map to six stages without losing cancellation or return information", () => {
  const states = {
    new: ["new"],
    quoted: ["quote_sent", "deposit_pending"],
    booked: [
      "confirmed",
      "scheduled_delivery",
      "pickup_scheduled",
      "preparing_equipment",
    ],
    out: ["active_rental", "return_due"],
    returned: ["returned", "inspection"],
    closed: ["completed", "cancelled"],
  };
  assert.equal(rentalStages.length, 6);
  for (const [key, values] of Object.entries(states)) {
    for (const status of values) assert.equal(rentalStage(status)?.key, key);
  }
  assert.equal(stageLabel("cancelled"), "Cancelled");
  assert.equal(stageLabel("completed"), "Completed");
  assert.equal(stageLabel("return_due"), "On rent");
  assert.equal(stageLabel("unknown_state"), "unknown state");
});
