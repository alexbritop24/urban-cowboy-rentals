import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  ArrowUpRight,
  Download,
  FileSignature,
  Plus,
  Printer,
  ReceiptText,
  Search,
  X,
} from "lucide-react";
import { Records } from "./OperatorTools";
import { supabase } from "../../lib/supabase";
import {
  readAgreements,
  readInvoices,
} from "../../services/documentHistoryService";
import {
  createRentalAgreement,
  getRentalAgreementById,
} from "../../services/agreementService";
import {
  createInvoiceFromAgreement,
  getInvoiceById,
} from "../../services/invoiceService";
import {
  formatDocumentCurrency as money,
  formatDocumentDate,
  formatDocumentStatus,
} from "../../utils/documentPresentation";
import { localDay } from "../../utils/rentalDesk";
import {
  billingReport,
  documentHistory,
  documentStatus,
  invoiceSources,
  monthKey,
  searchDocuments,
  type DocumentHeader,
  type DocumentView,
} from "../../utils/documentHistory";
import "./documentWorkspace.css";

type Source = {
  id: string;
  name: string;
  description: string;
  request: string;
  review?: boolean;
};
async function rentalSources(): Promise<Source[]> {
  const { data, error, count } = await supabase
    .from("rental_requests")
    .select(
      "id,full_name,business_name,equipment_requested,rental_start_date,availability_status,insurance_verification_status,rental_agreements(id)",
      { count: "exact" },
    )
    .or("is_test_data.is.null,is_test_data.eq.false")
    .in("status", ["new", "quote_sent", "deposit_pending", "confirmed"])
    .order("created_at", { ascending: false });
  if (error || !data || count !== data.length) throw new Error();
  return data
    .filter((row) => row.rental_agreements?.length === 0)
    .map((row) => ({
      id: row.id,
      request: row.id,
      name: row.business_name || row.full_name,
      description: [
        row.business_name && row.full_name,
        row.equipment_requested,
        formatDocumentDate(localDay(row.rental_start_date), "No start date"),
      ]
        .filter(Boolean)
        .join(" · "),
      review:
        !["available", "approved"].includes(row.availability_status) ||
        row.insurance_verification_status !== "verified",
    }));
}
async function finalizedSources(): Promise<Source[]> {
  const [leases, bills] = await Promise.all([readAgreements(), readInvoices()]);
  return invoiceSources(documentHistory(leases).entries, bills).map((row) => ({
    id: row.id,
    request: row.rental_request_id!,
    name: row.business_name || row.customer_name,
    description: [
      row.agreement_number,
      row.business_name && row.customer_name,
      row.equipment_requested,
    ]
      .filter(Boolean)
      .join(" · "),
  }));
}

function Creation({ kind, rows }: { kind: DocumentView; rows: Source[] }) {
  const agreement = kind === "agreements";
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [working, setWorking] = useState("");
  const [error, setError] = useState("");
  const matches = rows.filter((r) =>
    (r.name + " " + r.description)
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  async function create(row: Source) {
    if (working || row.review) return;
    setWorking(row.id);
    setError("");
    try {
      const doc = agreement
        ? await createRentalAgreement(row.id)
        : await createInvoiceFromAgreement(row.id);
      navigate(
        (agreement ? "/admin/agreement/" : "/invoice/") +
          encodeURIComponent(doc.id),
      );
    } catch {
      setError(
        agreement
          ? "Could not open the agreement. Review the rental details, availability and insurance, then refresh."
          : "Could not open the invoice. Check the accepted agreement and refresh invoice history.",
      );
    } finally {
      setWorking("");
    }
  }
  return (
    <div className="dc-create">
      <h2>{agreement ? "Choose a rental" : "Choose a finalized agreement"}</h2>
      <p>
        {agreement
          ? "Confirm availability and verify insurance in the rental before creating an agreement."
          : "Only finalized agreements without an original invoice appear here. Creating a draft does not issue it or charge the customer."}
      </p>
      <input
        type="search"
        aria-label="Find source"
        placeholder={
          agreement ? "Customer or equipment" : "Customer or agreement number"
        }
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {error && <p role="alert">{error}</p>}
      <div className="dc-pick">
        {matches.map((row) => (
          <div key={row.id}>
            <div>
              <Link
                to={
                  agreement
                    ? "/admin?request=" + encodeURIComponent(row.request)
                    : "/admin/agreement/" + encodeURIComponent(row.id)
                }
              >
                {row.name}
              </Link>
              <small>{row.description}</small>
            </div>
            {row.review ? (
              <Link to={"/admin?request=" + encodeURIComponent(row.request)}>
                Review rental →
              </Link>
            ) : (
              <button disabled={!!working} onClick={() => void create(row)}>
                {working === row.id
                  ? "Opening…"
                  : agreement
                    ? "Create agreement"
                    : "Create draft invoice"}
              </button>
            )}
          </div>
        ))}
        {!matches.length && (
          <p>
            {query
              ? "No matches."
              : agreement
                ? "No open requests without an agreement."
                : "No finalized agreements awaiting an invoice."}
          </p>
        )}
      </div>
      <Link to={agreement ? "/admin?request=new" : "/admin?view=agreements"}>
        {agreement ? "+ New rental" : "View rental agreements"} →
      </Link>
    </div>
  );
}

async function preparePdf(
  kind: DocumentView,
  row: DocumentHeader,
  printing: boolean,
) {
  const popup = printing ? window.open("", "_blank") : null;
  if (printing && !popup) return "Allow pop-ups to print, or download the PDF.";
  try {
    if (popup) popup.document.body.textContent = "Preparing PDF…";
    const pdf = await import("../../utils/generateInvoicePdf");
    if (kind === "agreements") {
      const agreement = await getRentalAgreementById(row.id);
      if (
        !agreement ||
        agreement.id !== row.id ||
        agreement.rental_request_id !== row.rental_request_id
      )
        throw new Error();
      const { generateAgreementPdf, createAgreementPdfBlob } = await import(
        "../../utils/generateAgreementPdf"
      );
      if (popup)
        await pdf.openPdfForPrint(
          () => createAgreementPdfBlob(agreement),
          popup,
        );
      else await generateAgreementPdf(agreement);
    } else {
      const invoice = await getInvoiceById(row.id);
      if (
        !invoice ||
        invoice.id !== row.id ||
        invoice.rental_request_id !== row.rental_request_id
      )
        throw new Error();
      if (popup) await pdf.printInvoicePdf(invoice, popup);
      else await pdf.downloadInvoicePdf(invoice);
    }
    return "";
  } catch {
    if (popup && !popup.closed) popup.close();
    return "PDF unavailable. Open the document to check its saved details and any review requirements.";
  }
}

function History({
  rows,
  kind,
  reportMonth,
}: {
  rows: DocumentHeader[];
  kind: DocumentView;
  reportMonth?: string;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState<{ id: string; error: string } | null>(
    null,
  );
  const [limit, setLimit] = useState(30);
  const { entries, unlinked } = documentHistory(rows);
  const report = reportMonth ? billingReport(entries, reportMonth) : null;
  const records = report?.rows ?? entries;
  const matches = searchDocuments(records, query, filter);
  const statuses = [...new Set(records.map(documentStatus))].sort();
  const agreement = kind === "agreements";
  const Icon = agreement ? FileSignature : ReceiptText;
  async function pdf(row: DocumentHeader, print: boolean) {
    if (busy) return;
    setBusy(row.id);
    setMessage(null);
    try {
      setMessage({ id: row.id, error: await preparePdf(kind, row, print) });
    } finally {
      setBusy("");
    }
  }
  return (
    <>
      {report && (
        <>
          <div className="dc-totals">
            <div>
              Invoices issued<strong>{report.rows.length}</strong>
            </div>
            <div>
              Invoiced<strong>{money(report.billed)}</strong>
            </div>
            <div>
              Still outstanding<strong>{money(report.open)}</strong>
            </div>
          </div>
          {report.excluded > 0 && (
            <p role="alert">
              {report.excluded} records excluded due to type, currency, missing
              issue date or invalid amounts.
            </p>
          )}
        </>
      )}
      <div className="dc-panel">
        <div className="dc-tools">
          <label>
            <Search size={17} />
            <input
              type="search"
              aria-label="Search documents"
              placeholder="Number, customer, equipment"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setLimit(30);
              }}
            />
          </label>
          <select
            aria-label="Document status"
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              setLimit(30);
            }}
          >
            <option value="">All statuses</option>
            {statuses.map((status) => (
              <option key={status} value={status}>
                {formatDocumentStatus(status)}
              </option>
            ))}
          </select>
          <span aria-live="polite">
            {matches.length} of {records.length}
          </span>
        </div>
        {unlinked > 0 && (
          <p role="alert">
            {unlinked} records excluded because the rental link could not be
            verified.
          </p>
        )}

        <div aria-hidden="true" className="dc-row dc-header">
          <span>{agreement ? "Agreement" : "Invoice"}</span>
          <span>Customer & equipment</span>
          <span>Status</span>
          <span>Total</span>
          <span>Actions</span>
        </div>
        <ul aria-label="Document history">
          {matches.slice(0, limit).map((row) => {
            const status = documentStatus(row);
            const number = agreement
              ? row.agreement_number
              : row.invoice_number;
            const href =
              (agreement ? "/admin/agreement/" : "/invoice/") +
              encodeURIComponent(row.id);
            return (
              <li className="dc-row" key={row.id}>
                <Link to={href}>
                  <Icon size={19} />
                  <div>
                    {number}
                    <small>
                      {formatDocumentDate(
                        localDay(report ? row.issued_at : row.created_at),
                      )}
                    </small>
                  </div>
                </Link>
                <div>
                  {row.business_name || row.customer_name}
                  <small>{row.equipment_requested}</small>
                </div>
                <div>
                  <span data-status={status}>
                    {formatDocumentStatus(status)}
                  </span>
                </div>
                <div>
                  {row.total_amount != null &&
                  Number.isFinite(Number(row.total_amount)) &&
                  (agreement || row.currency === "USD")
                    ? money(Number(row.total_amount))
                    : "Review"}
                  {!agreement && row.invoice_type !== "original_rental" && (
                    <small>
                      {formatDocumentStatus(row.invoice_type || "Check type")}
                    </small>
                  )}
                </div>
                <div className="dc-actions">
                  <Link aria-label={"Open " + number} to={href}>
                    Open <ArrowUpRight size={15} />
                  </Link>
                  <button
                    disabled={!!busy}
                    title="Download PDF"
                    aria-label={"Download PDF " + number}
                    onClick={() => void pdf(row, false)}
                  >
                    <Download size={16} />
                  </button>
                  <button
                    disabled={!!busy}
                    title="Open PDF for printing"
                    aria-label={"Print " + number}
                    onClick={() => void pdf(row, true)}
                  >
                    <Printer size={16} />
                  </button>
                  {busy === row.id && <small role="status">Preparing…</small>}
                </div>
                {message?.id === row.id && message.error && (
                  <p role="alert" className="col-span-full">
                    {message.error}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
        {!matches.length && (
          <p className="dc-empty">
            {records.length
              ? "No matches. Change the search or status filter."
              : "No documents to show."}
          </p>
        )}
        {limit < matches.length && (
          <button className="dc-more" onClick={() => setLimit(limit + 30)}>
            Show more
          </button>
        )}
      </div>
    </>
  );
}

export default function DocumentWorkspace({
  view,
  now,
}: {
  view: DocumentView | "reports";
  now: number;
}) {
  const [creating, setCreating] = useState(false);
  const [month, setMonth] = useState(monthKey(now));
  const report = view === "reports";
  const agreement = view === "agreements";
  const kind = agreement ? "agreements" : "invoices";
  return (
    <section className="dc-work">
      <div className="dc-title">
        <h1>
          {report ? "Reports" : agreement ? "Rental agreements" : "Invoices"}
        </h1>
        {!report && (
          <button
            aria-expanded={creating}
            onClick={() => setCreating(!creating)}
          >
            {creating ? <X size={18} /> : <Plus size={18} />}
            {creating ? "Close" : agreement ? "New agreement" : "New invoice"}
          </button>
        )}
      </div>
      {report ? (
        <>
          <h2>Monthly billing</h2>
          <p>
            Original USD invoices issued in Utah during this month, including
            deposits. Excludes drafts, voids and cancellations. Outstanding
            amounts are current. These totals do not measure cash received.
          </p>
          <label className="dc-month">
            Issue month{" "}
            <input
              type="month"
              value={month}
              onChange={(e) => {
                if (/^\d{4}-\d{2}$/.test(e.target.value))
                  setMonth(e.target.value);
              }}
            />
          </label>
        </>
      ) : (
        <p>
          {agreement
            ? "Find a saved agreement or start one from a rental request."
            : "Create a draft from a finalized agreement. Open an invoice to issue it or record a payment."}
        </p>
      )}
      {creating && (
        <div className="dc-source">
          <Records
            refreshLabel="Refresh choices"
            load={agreement ? rentalSources : finalizedSources}
          >
            {(rows) => <Creation kind={kind} rows={rows} />}
          </Records>
        </div>
      )}
      <div className="dc-history">
        <Records load={agreement ? readAgreements : readInvoices}>
          {(rows) => (
            <History
              key={month}
              rows={rows}
              kind={kind}
              reportMonth={report ? month : undefined}
            />
          )}
        </Records>
      </div>
    </section>
  );
}
