export interface QuoteLine {
  display_order: number;
  equipment_name: string;
  quantity: number;
  start_date: string;
  end_date: string;
  published_total: number | null;
}

// Only use the stored price. A later catalog edit must not change a quote.
export function savedQuoteLines(items: QuoteLine[] | undefined, basis: string | null, subtotal: number | null) {
  if (!items?.length || !subtotal || subtotal <= 0 || !Number.isFinite(subtotal)) return null;
  const manual = basis === "manual" && items.length === 1;
  if (!manual && basis !== "published") return null;
  const lines = [...items].sort((a,b) => a.display_order - b.display_order);
  let cents = 0;
  const result = [];
  for (const line of lines) {
    const amount = manual ? subtotal : line.published_total;
    if (!amount || amount <= 0 || !Number.isFinite(amount) || !line.equipment_name?.trim() ||
        !Number.isInteger(line.quantity) || line.quantity < 1 ||
        !(Date.parse(line.start_date) < Date.parse(line.end_date))) return null;
    cents += Math.round(amount * 100);
    result.push({ ...line, amount });
  }
  return cents === Math.round(subtotal * 100) ? result : null;
}
