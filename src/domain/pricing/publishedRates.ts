const durations = new Map([
  ["1 Day", 1], ["2 Days", 2], ["1 Week", 7], ["2 Weeks", 14],
  ["3 Weeks", 21], ["4 Weeks", 28],
]);
const day = 86400000;
const utah = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Denver", timeZoneName: "longOffset",
});
function localClock(ms: number) {
  const offset = utah.formatToParts(ms).find(p => p.type === "timeZoneName")!.value;
  const [hours, minutes] = offset.slice(4).split(":").map(Number);
  return ms + (offset[3] === "-" ? -1 : 1) * (hours * 60 + minutes) * 60000;
}

export interface PublishedSchedule {
  startDate: string;
  endDate: string;
  quantity: number;
  rates?: readonly { label: string; price: number }[];
}

export function rentalBillingDays(start: string, end: string): number {
  const a = Date.parse(start), b = Date.parse(end);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return 0;
  return Math.max(1, Math.ceil((localClock(b) - localClock(a)) / day));
}

// Minimum price to cover the requested days. A longer rate caps the price
// without changing the customer's pickup, return or reservation window.
export function publishedPrice(item: PublishedSchedule) {
  const days = rentalBillingDays(item.startDate, item.endDate);
  if (!days || days > 365 || !Number.isInteger(item.quantity) ||
      item.quantity < 1 || item.quantity > 100) return null;
  const prices = new Map<string, number>();
  for (const { label, price } of item.rates ?? []) {
    if ((!durations.has(label) && label !== "4hr") || !Number.isFinite(price) || price <= 0 || price > 99999999.99 ||
        Math.round(price * 100) / 100 !== price || prices.has(label)) return null;
    prices.set(label, Math.round(price * 100));
  }
  if (!prices.has("1 Day")) return null;
  const costs = [0];
  const choices: string[] = [];
  for (let i = 1; i <= days; i++) {
    costs[i] = Infinity;
    for (const [label, length] of durations) {
      const cents = prices.get(label);
      if (!cents) continue;
      const cost = cents + costs[Math.max(0, i - length)];
      if (cost < costs[i]) {
        costs[i] = cost;
        choices[i] = label;
      }
    }
  }
  const short = prices.get("4hr");
  const hours = (Date.parse(item.endDate) - Date.parse(item.startDate)) / 3600000;
  if (short && hours <= 4 && short < costs[days]) {
    return { total: short * item.quantity / 100, basis: "4-hour rate" };
  }
  const counts = new Map<string, number>();
  for (let i = days; i > 0;) {
    const label = choices[i];
    counts.set(label, (counts.get(label) ?? 0) + 1);
    i -= durations.get(label)!;
  }
  const basis = Array.from(counts, ([label, count]) =>
    count > 1 ? count + " × " + label : label).join(" + ");
  return { total: costs[days] * item.quantity / 100, basis };
}

export function publishedLineTotal(item: PublishedSchedule): number | null {
  return publishedPrice(item)?.total ?? null;
}

export function publishedSubtotal(items: readonly PublishedSchedule[]): number | null {
  if (!items.length) return null;
  let cents = 0;
  for (const item of items) {
    const total = publishedLineTotal(item);
    if (total === null) return null;
    cents += Math.round(total * 100);
  }
  return cents / 100;
}
