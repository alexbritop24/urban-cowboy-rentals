import type { BookingAlert } from "./bookingAlerts";
export interface DeskRental {
  rental_request_items?: readonly unknown[];
  booking_alerts?: BookingAlert | null;
  id: string;
  full_name: string;
  business_name?: string | null;
  equipment_requested: string;
  pickup_date?: string | null;
  return_date?: string | null;
  rental_start_date: string | null;
  rental_end_date: string | null;
  fulfillment_type: string | null;
  status: string | null;
  approval_status: string;
  payment_status: string | null;
  pricing_basis: string | null;
  quote_amount: number | null;
  availability_status: string | null;
  priority: string | null;
  source: string;
  contact?: { method: "spoke" | "sent_mail"; created_at: string } | null;
}

const utah = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Denver" });
export function localDay(value: string | null | undefined) {
  if (!value || !Number.isFinite(Date.parse(value))) return "";
  return value.length === 10 ? value : utah.format(new Date(value));
}
export const shiftDay = (date: string, offset: number) =>
  new Date(Date.parse(date + "T12:00Z") + offset * 86400000)
    .toISOString()
    .slice(0, 10);
export const dateLabel = (date: string, options: Intl.DateTimeFormatOptions) =>
  date
    ? new Date(date + "T12:00Z").toLocaleDateString("en-US", {
        ...options,
        timeZone: "UTC",
      })
    : "TBD";
export function schedule(r: DeskRental, now: number) {
  const start = localDay(r.pickup_date) || localDay(r.rental_start_date);
  const end = localDay(r.return_date) || localDay(r.rental_end_date);
  const out = ["active_rental", "return_due"].includes(r.status ?? "");
  const booked = [
    "confirmed",
    "preparing_equipment",
    "scheduled_delivery",
    "pickup_scheduled",
  ].includes(r.status ?? "");
  const due =
    r.return_date && /T.*(Z|[+-]\d\d:?\d\d)$/i.test(r.return_date)
      ? Date.parse(r.return_date)
      : NaN;
  const today = utah.format(now);
  const late =
    out && (Number.isFinite(due) ? due < now : Boolean(end && end < today));
  return {
    start,
    end,
    out,
    booked,
    late,
    starts: booked && start === today,
    returns: (out || booked) && end === today,
  };
}

export function nextAction(r: DeskRental, now: number) {
  const { out, booked, late, returns } = schedule(r, now);
  if (r.status === "completed" || r.status === "cancelled")
    return "View history";
  if (late) return "Follow up on return";
  if (out)
    return returns || r.status === "return_due"
      ? "Check return"
      : "Track rental";
  if (r.status === "returned") return "Inspect equipment";
  if (r.status === "inspection") return "Review inspection";
  if (r.availability_status === "conflict") return "Resolve conflict";
  if (booked)
    return r.approval_status !== "approved"
      ? "Review approval"
      : /deliver/i.test(r.fulfillment_type ?? "")
        ? "Prepare delivery"
        : "Prepare pickup";
  if (r.status === "new") {
    if (
      !r.quote_amount ||
      !["published", "manual"].includes(r.pricing_basis ?? "")
    )
      return "Needs price review";
    return r.availability_status === "available"
      ? "Review quote"
      : "Check availability";
  }
  if (r.status === "deposit_pending") return "Review deposit";
  if (r.status === "quote_sent") return "Follow up on quote";
  return "Review rental";
}

const utahClock = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Denver",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

export function dailyAgenda(requests: DeskRental[], day: string, now: number) {
  return requests
    .flatMap((request) => {
      const period = schedule(request, now);
      const events = [];
      for (const kind of ["start", "return"] as const) {
        const isStart = kind === "start";
        if (
          isStart
            ? !period.booked || period.start !== day
            : !(period.booked || period.out) || period.end !== day
        )
          continue;
        const raw = isStart ? request.pickup_date : request.return_date;
        const timestamp =
          raw && /T.*(Z|[+-]\d\d:?\d\d)$/i.test(raw) ? Date.parse(raw) : NaN;
        events.push({
          request,
          kind,
          label: isStart
            ? /deliver/i.test(request.fulfillment_type ?? "")
              ? "Delivery"
              : /pick/i.test(request.fulfillment_type ?? "")
                ? "Pickup"
                : "Start"
            : "Return",
          time: Number.isFinite(timestamp)
            ? utahClock.format(timestamp)
            : "Time TBD",
          order: Number.isFinite(timestamp) ? timestamp : Infinity,
        });
      }
      return events;
    })
    .sort((a, b) => a.order - b.order);
}

// Keep detailed database states for transitions and show a short stage in the desk.
export const rentalStages = [
  { key: "new", label: "New", states: ["new"] },
  { key: "quoted", label: "Quoted", states: ["quote_sent", "deposit_pending"] },
  {
    key: "booked",
    label: "Booked",
    states: [
      "confirmed",
      "preparing_equipment",
      "scheduled_delivery",
      "pickup_scheduled",
    ],
  },
  { key: "out", label: "On rent", states: ["active_rental", "return_due"] },
  { key: "returned", label: "Returned", states: ["returned", "inspection"] },
  { key: "closed", label: "Closed", states: ["completed", "cancelled"] },
];

export function rentalStage(status: string | null) {
  return rentalStages.find((stage) => stage.states.includes(status || "new"));
}
export function stageLabel(status: string | null) {
  if (status === "cancelled") return "Cancelled";
  if (status === "completed") return "Completed";
  return (
    rentalStage(status)?.label ?? status?.replaceAll("_", " ") ?? "Unknown"
  );
}
