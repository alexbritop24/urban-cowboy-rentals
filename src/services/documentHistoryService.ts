import { supabase } from "../lib/supabase";
import type { DocumentHeader, DocumentView } from "../utils/documentHistory";

const base =
  "id,rental_request_id,created_at,status,customer_name,business_name,equipment_requested,total_amount,rental_requests(is_test_data)";
const settings = {
  agreements: {
    table: "rental_agreements",
    fields: "agreement_number,locked_at,acceptance_acknowledged",
  },
  invoices: {
    table: "invoices",
    fields:
      "invoice_number,invoice_type,rental_agreement_id,currency,balance_due,issued_at",
  },
};

export async function readHistory(
  view: DocumentView,
): Promise<DocumentHeader[]> {
  const { table, fields } = settings[view];
  const rows: DocumentHeader[] = [];
  const seen = new Set<string>();
  let expected: number | null = null;
  do {
    const { data, error, count } = await supabase
      .from(table)
      .select(base + "," + fields, { count: "exact" })
      .order("created_at", { ascending: false })
      .order("id")
      .range(rows.length, rows.length + 249);
    if (
      error ||
      !data ||
      count === null ||
      (expected !== null && expected !== count) ||
      (!data.length && count > 0)
    )
      throw new Error("Incomplete document history");
    expected = count;
    for (const item of data as unknown as DocumentHeader[]) {
      if (!item.id || seen.has(item.id))
        throw new Error("Document list changed");
      seen.add(item.id);
      rows.push(item);
    }
  } while (rows.length < expected);
  if (rows.length !== expected) throw new Error("Inconsistent document count");
  return rows;
}
export const readAgreements = () => readHistory("agreements");
export const readInvoices = () => readHistory("invoices");
