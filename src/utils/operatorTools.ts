import { localDay } from "./rentalDesk.ts";
import type { DeskRental } from "./rentalDesk";
import type { RentalApprovalChecklist } from "../domain/models/rentalApproval";

export interface UnitLine {
  equipment_id: string | null;
  equipment_name: string;
  serial_number: string | null;
  quantity: number;
  start_date: string;
  end_date: string;
}
export interface FleetRecord {
  id: string;
  status: string;
  approval_status: string;
  full_name: string;
  business_name: string | null;
  equipment_requested: string;
  rental_request_items: UnitLine[];
  rental_agreements: { status: string; agreement_items: UnitLine[] }[];
}
export interface Balance {
  id: string;
  invoice_number: string;
  customer_name: string;
  business_name: string | null;
  balance_due: number;
  amount_paid: number;
  currency: string;
  status: string;
  due_at: string | null;
  rental_request_id: string | null;
  rental_requests: { is_test_data: boolean } | null;
}
export function openBalances(rows: Balance[]) {
  const open = rows.filter(
    (r) =>
      !r.rental_requests?.is_test_data &&
      ["issued", "overdue", "partially_paid"].includes(r.status),
  );
  const review = open.filter(
    (r) =>
      !r.rental_requests ||
      r.currency !== "USD" ||
      r.balance_due == null ||
      !Number.isFinite(Number(r.balance_due)) ||
      Number(r.balance_due) < 0,
  );
  const entries = open
    .filter((r) => !review.includes(r) && Number(r.balance_due) > 0)
    .sort(
      (a, b) =>
        (Date.parse(a.due_at || "") || Infinity) -
        (Date.parse(b.due_at || "") || Infinity),
    );
  return { entries, review };
}
export function buildFleet(
  records: FleetRecord[],
  catalog: { id: string; name: string }[],
  now: number,
) {
  type Slot = {
    id: string;
    name: string;
    start: string;
    end: string;
    quantity: number;
    state: string;
  };
  const groups = new Map<
    string,
    { name: string; units: Map<string, Slot[]> }
  >();
  for (const item of catalog)
    groups.set(item.id, { name: item.name, units: new Map() });
  const review = new Set<FleetRecord>();
  for (const r of records) {
    if (r.status === "completed" || r.approval_status === "reversed" ||
        (r.status === "cancelled" && r.approval_status !== "approved"))
      continue;
    if (r.status === "cancelled") review.add(r);
    const agreements = r.rental_agreements.filter(
      (a) => a.status !== "cancelled",
    );
    const schedule = agreements.flatMap((a) => a.agreement_items);
    if (agreements.length && !schedule.length) review.add(r);
    const lines = schedule.length ? schedule : r.rental_request_items;
    if (!lines.length || agreements.length > 1) review.add(r);
    for (const line of lines) {
      const key = line.equipment_id;
      // The approval RPC uses inclusive Utah dates, including the return day.
      if (
        !key ||
        !Number.isFinite(Date.parse(line.start_date)) ||
        !Number.isFinite(Date.parse(line.end_date)) ||
        Date.parse(line.end_date) <= Date.parse(line.start_date)
      ) {
        review.add(r);
        continue;
      }
      const start = localDay(line.start_date);
      const end = localDay(line.end_date);
      const unit = line.serial_number?.trim().toUpperCase() || "";
      const out = ["active_rental", "return_due"].includes(r.status);
      const booked =
        r.approval_status === "approved" ||
        [
          "confirmed",
          "preparing_equipment",
          "pickup_scheduled",
          "scheduled_delivery",
        ].includes(r.status);
      const state = ["returned", "inspection"].includes(r.status)
        ? "Inspection"
        : out
          ? Date.parse(line.end_date) < now ? "Late" : "On rent"
          : booked ? "Booked" : agreements.length ? "Held" : "Inquiry";
      if (!groups.has(key))
        groups.set(key, { name: line.equipment_name, units: new Map() });
      const units = groups.get(key)!.units;
      const slots = units.get(unit) ?? [];
      slots.push({
        id: r.id,
        name: r.business_name || r.full_name,
        start,
        end,
        quantity: line.quantity,
        state,
      });
      units.set(unit, slots);
    }
  }
  const machines = Array.from(groups, ([key, group]) => {
    if (!group.units.size) group.units.set("", []);
    return Array.from(group.units, ([serial, slots]) => ({
      key: key + "-" + serial,
      name: group.name,
      serial,
      slots,
    }));
  }).flat();
  return { machines, review: Array.from(review) };
}

export function guideStep(
  r: DeskRental,
  check: RentalApprovalChecklist | null,
): ["status" | "approval" | "quote" | "documents" | "agreement", string] {
  if (["cancelled", "completed"].includes(r.status || ""))
    return ["status", "Review the closed rental and its records."];
  if (["returned", "inspection"].includes(r.status || ""))
    return [
      "status",
      "Inspect the equipment and reconcile charges before closing.",
    ];
  if (["active_rental", "return_due"].includes(r.status || ""))
    return [
      "status",
      "Confirm physical return before marking this rental returned.",
    ];
  if (!check || check.rentalRequestId !== r.id)
    return ["approval", "Check requirements before releasing equipment."];
  const passed = (key: string) =>
    check.checks.some((c) => c.key === key && c.state === "pass");
  if (
    !passed("item_data_complete") ||
    !passed("initial_availability") ||
    r.availability_status === "conflict"
  )
    return [
      "approval",
      "Check equipment, dates and availability before quoting.",
    ];
  if (
    check.approvalState === "approved" &&
    r.approval_status === "approved" &&
    ["new", "quote_sent", "deposit_pending"].includes(r.status ?? "") &&
    [
      "driver_license",
      "driver_license_verification",
      "insurance",
      "insurance_verification",
      "card_authorization",
      "acceptance",
      "agreement_final",
      "payment_requirement",
      "final_availability",
    ].every(passed)
  )
    return ["status", "Confirm the booking before pickup or delivery."];
  if (
    r.status === "new" &&
    (!r.quote_amount ||
      !["manual", "published"].includes(r.pricing_basis ?? ""))
  )
    return ["quote", "Resolve the equipment price before sending any quote."];
  if (r.status === "new")
    return [
      "quote",
      "Review the price and send the quote once from your email app.",
    ];
  if (
    ![
      "driver_license",
      "driver_license_verification",
      "insurance",
      "insurance_verification",
    ].every(passed)
  )
    return ["documents", "Collect and verify the license and insurance."];
  if (!["acceptance", "card_authorization", "agreement_final"].every(passed))
    return [
      "agreement",
      "Review the agreement and record acceptance and card authorization.",
    ];
  if (!passed("payment_requirement"))
    return check.paymentPolicy === "unconfigured"
      ? ["approval", "Payment requirements need configuration. Hold release."]
      : [
          "agreement",
          "Open the finalized agreement and review its invoice and payment requirement.",
        ];
  if (
    check.approvalState !== "approved" ||
    r.approval_status !== "approved" ||
    !passed("final_availability")
  )
    return ["approval", "Review approval before handing over equipment."];
  return ["status", "Verify the handoff and record pickup or delivery."];
}
