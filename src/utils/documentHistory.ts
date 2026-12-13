export type DocumentView = "agreements" | "invoices";
export type DocumentHeader = {
  id: string;
  rental_request_id: string | null;
  created_at: string;
  customer_name: string;
  business_name: string | null;
  equipment_requested: string | null;
  total_amount: number | null;
  status: string;
  rental_requests: { is_test_data: boolean | null } | null;
  agreement_number?: string;
  locked_at?: string | null;
  acceptance_acknowledged?: boolean;
  invoice_number?: string;
  invoice_type?: string;
  rental_agreement_id?: string | null;
  currency?: string;
  issued_at?: string | null;
  balance_due?: number | null;
};

export function documentStatus(row: DocumentHeader) {
  if (row.status === "cancelled" || !row.agreement_number) return row.status;
  if (row.locked_at) return "finalized";
  if (row.acceptance_acknowledged) return "accepted";
  return row.status === "ready" ? "review" : row.status;
}

export function documentHistory(rows: DocumentHeader[]) {
  const visible = rows.filter((r) => r.rental_requests?.is_test_data !== true);
  return {
    entries: visible.filter((r) => r.rental_request_id && r.rental_requests),
    unlinked: visible.filter((r) => !r.rental_request_id || !r.rental_requests)
      .length,
  };
}

export function searchDocuments(
  rows: DocumentHeader[],
  text: string,
  status: string,
) {
  const query = text.trim().toLowerCase();
  return rows.filter(
    (r) =>
      (!status || documentStatus(r) === status) &&
      [
        r.agreement_number,
        r.invoice_number,
        r.customer_name,
        r.business_name,
        r.equipment_requested,
      ].some((value) => value?.toLowerCase().includes(query)),
  );
}

export function invoiceSources(
  agreements: DocumentHeader[],
  invoices: DocumentHeader[],
) {
  const originals = new Set(
    invoices
      .filter((i) => i.invoice_type === "original_rental")
      .map((i) => i.rental_agreement_id),
  );
  return agreements.filter(
    (a) =>
      a.status === "ready" &&
      a.locked_at &&
      a.acceptance_acknowledged &&
      !originals.has(a.id),
  );
}

const utahMonth = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "America/Denver",
  month: "2-digit",
  year: "numeric",
});
export const monthKey = (date: number) => utahMonth.format(date);
export function billingReport(invoices: DocumentHeader[], month: string) {
  const rows: DocumentHeader[] = [];
  let billed = 0,
    open = 0,
    excluded = 0;
  for (const row of invoices) {
    if (["draft", "cancelled", "void"].includes(row.status)) continue;
    const timestamp = Date.parse(row.issued_at || "");
    if (!Number.isFinite(timestamp)) {
      excluded++;
      continue;
    }
    if (monthKey(timestamp) !== month) continue;
    if (
      row.currency !== "USD" ||
      row.invoice_type !== "original_rental" ||
      !["issued", "overdue", "partially_paid", "paid"].includes(row.status) ||
      ![row.total_amount, row.balance_due].every(
        (n) => typeof n === "number" && Number.isFinite(n) && n >= 0,
      ) ||
      Number(row.balance_due) > Number(row.total_amount)
    ) {
      excluded++;
      continue;
    }
    rows.push(row);
    billed += Math.round(Number(row.total_amount) * 100);
    open += Math.round(Number(row.balance_due) * 100);
  }
  return { rows, billed: billed / 100, open: open / 100, excluded };
}
