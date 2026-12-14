import { useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { getBookableEquipment } from "../../data/equipmentSelectors";
import { applicationFeatureFlags } from "../../config/featureFlags";
import CustomerUploads, { type Slots, uploadsEnabled } from "./CustomerUploads";
import RenterProfile from "./RenterProfile";
import { Link, useSearchParams } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import {
  formatDocumentCurrency,
  formatDocumentDate,
} from "../../utils/documentPresentation";

interface CustomerRental {
  id: string;
  documents?: Slots | null;
  items?: { id: string; quantity: number }[] | null;
  equipment: string;
  start_date: string | null;
  end_date: string | null;
  status: string;
  quote_amount: number | null;
  agreements: { id: string; number: string }[];
  invoices: { id: string; number: string }[];
}
const tabs = [
  ["rentals", "My rentals"],
  ["documents", "My documents"],
  ["invoices", "Agreements & invoices"],
  ["profile", "My profile"],
] as const;
const catalog = getBookableEquipment();
function repeatLink(rental: CustomerRental) {
  const item = catalog.find((x) => x.name === rental.equipment);
  const items = rental.items?.length
    ? rental.items
    : item
      ? [{ id: item.id, quantity: 1 }]
      : [];
  if (
    !items.length ||
    items.length > 25 ||
    items.some(
      (x) => !catalog.some((y) => y.id === x.id) || x.quantity > 100,
    ) ||
    (!applicationFeatureFlags.multiItemRentalRequests &&
      (items.length > 1 || items[0].quantity !== 1))
  )
    return null;
  const params = new URLSearchParams();
  for (const line of items) {
    params.append("equipment", line.id);
    params.append("quantity", String(line.quantity));
  }
  return "/book?" + params;
}
export default function CustomerRentals({ user }: { user: User }) {
  const userId = user.id;
  const [params, setParams] = useSearchParams();
  const selected = params.get("tab");
  const tab = tabs.find(([key]) => key === selected)?.[0] ?? "rentals";
  function show(key: string) {
    const next = new URLSearchParams(params);
    next.set("tab", key);
    setParams(next, { preventScrollReset: true });
  }
  const selectedItem = catalog.find((x) => x.id === params.get("equipment"));

  const [rentals, setRentals] = useState<CustomerRental[]>([]);
  const [loading, setLoading] = useState(true);
  const [historyFailed, setHistoryFailed] = useState(false);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const { data, error } = await supabase.rpc("get_my_rentals");
        if (error || !Array.isArray(data))
          throw new Error("Could not load your rentals. Please try again.");
        if (active) {
          setHistoryFailed(false);
          setRentals(data);
          setError("");
        }
      } catch {
        if (active) {
          setHistoryFailed(true);
          setError("Could not load your rentals. Please try again.");
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [userId, revision]);
  const download = async (type: "agreement" | "invoice", id: string) => {
    if (busy) return;
    setBusy(id);
    setError("");
    try {
      let blob: Blob;
      let filename: string;
      if (type === "invoice") {
        const { getInvoiceById } = await import(
          "../../services/invoiceService"
        );
        const { createInvoicePdfBlob } = await import(
          "../../utils/generateInvoicePdf"
        );
        const invoice = await getInvoiceById(id);
        if (!invoice) throw new Error("Invoice unavailable");
        blob = await createInvoicePdfBlob(invoice);
        filename = invoice.invoice_number;
      } else {
        const { getRentalAgreementById } = await import(
          "../../services/agreementService"
        );
        const agreement = await getRentalAgreementById(id);
        if (!agreement || agreement.snapshot_availability.status !== "verified")
          throw new Error("Agreement unavailable");
        const { pdf } = await import("@react-pdf/renderer");
        const { default: AgreementPdfDocument } = await import(
          "../agreement/pdf/AgreementPdfDocument"
        );
        blob = await pdf(
          <AgreementPdfDocument agreement={agreement} />,
        ).toBlob();
        filename = agreement.agreement_number;
      }
      const url = URL.createObjectURL(blob);
      try {
        const link = document.createElement("a");
        link.href = url;
        link.download = `${filename.replace(/[^a-zA-Z0-9_-]/g, "_")}.pdf`;
        document.body.appendChild(link);
        link.click();
        link.remove();
      } finally {
        window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      }
    } catch {
      setError(
        "Could not download this document. Please try again or contact Urban Cowboy Rentals.",
      );
    } finally {
      setBusy(null);
    }
  };
  const refresh = () => setRevision((value) => value + 1);
  const completed = rentals.filter((r) => r.status === "completed").length;
  const updated = rentals.every((r) => Object.hasOwn(r, "items"));
  const needsUpload = (r: CustomerRental) =>
    uploadsEnabled &&
    r.documents &&
    Object.values(r.documents).some((d) => d.canUpload);
  const visible = (historyFailed ? [] : rentals).filter(
    (r) =>
      tab === "rentals" ||
      (tab === "documents"
        ? r.documents
        : r.agreements.length || r.invoices.length),
  );
  return (
    <section className="mt-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#56462e] bg-[#211d16] p-5">
        <div>
          <p className="text-sm text-stone-300">Lifetime rentals</p>
          <p className="mt-1">
            <strong className="text-3xl text-[#ffc349]">
              {loading || historyFailed || !updated ? "—" : completed}
            </strong>{" "}
            completed
          </p>
        </div>
        <Link
          to={
            selectedItem
              ? "/book?equipment=" + encodeURIComponent(selectedItem.id)
              : "/book"
          }
          className="rounded-lg bg-[#f4b000] px-4 py-3 font-bold text-black"
        >
          {selectedItem ? "Continue booking" : "Request equipment"}
        </Link>
      </div>
      <nav
        aria-label="Account sections"
        className="flex flex-wrap gap-x-5 gap-y-1 border-b border-stone-700"
      >
        {tabs.map(([key, label]) => (
          <button
            key={key}
            aria-current={tab === key ? "page" : undefined}
            className="border-b-2 border-transparent py-3 text-sm font-semibold text-stone-300 aria-[current=page]:border-amber-400 aria-[current=page]:text-amber-300"
            onClick={() => show(key)}
          >
            {label}
          </button>
        ))}
      </nav>
      {tab === "profile" ? (
        <RenterProfile user={user} />
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-xl font-bold">
              {tab === "rentals"
                ? "Rental history"
                : tab === "documents"
                  ? "License & insurance"
                  : "Final documents"}
            </h2>
            <button
              onClick={refresh}
              className="text-sm text-amber-200 underline"
            >
              Refresh rentals
            </button>
          </div>
          {loading && <p role="status">Loading rentals…</p>}
          {error && (
            <p role="alert" className="text-red-200">
              {error}
            </p>
          )}
          {!loading && !error && !visible.length && (
            <p>
              {tab === "rentals"
                ? "Your requests will appear here."
                : tab === "documents"
                  ? "When a quote is ready, check here for document requests. Contact us for help."
                  : "Your finalized agreements and issued invoices will appear here."}
            </p>
          )}
          {visible.map((rental) => {
            const repeat = repeatLink(rental);
            return (
              <article
                key={rental.id}
                className="rounded-xl border border-[#514337] bg-[#1c1915] p-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="font-bold">{rental.equipment}</h3>
                    <p className="mt-1 text-sm text-stone-300">
                      {formatDocumentDate(rental.start_date)} –{" "}
                      {formatDocumentDate(rental.end_date)}
                    </p>
                  </div>
                  {tab === "rentals" && (
                    <span className="text-sm capitalize text-amber-200">
                      {rental.status.replaceAll("_", " ")}
                    </span>
                  )}
                </div>
                {tab === "rentals" && (
                  <>
                    {rental.quote_amount !== null && (
                      <p className="mt-3">
                        Quoted amount{" "}
                        {formatDocumentCurrency(rental.quote_amount)}
                      </p>
                    )}
                    <div className="mt-3 flex flex-wrap gap-4 text-sm font-bold text-amber-300">
                      {rental.documents && (
                        <button onClick={() => show("documents")}>
                          {needsUpload(rental)
                            ? "Upload documents"
                            : "Check documents"}
                        </button>
                      )}
                      {!!(
                        rental.agreements.length || rental.invoices.length
                      ) && (
                        <button onClick={() => show("invoices")}>
                          View paperwork
                        </button>
                      )}
                      {rental.status === "completed" && (
                        <Link to={repeat || "/book"}>
                          {repeat ? "Rent again" : "Choose equipment"}
                        </Link>
                      )}
                    </div>
                  </>
                )}
                {tab === "documents" && rental.documents && (
                  <CustomerUploads
                    id={rental.id}
                    slots={rental.documents}
                    refresh={refresh}
                  />
                )}
                {tab === "invoices" && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {rental.agreements.map((doc) => (
                      <button
                        key={doc.id}
                        disabled={busy !== null}
                        className="rounded-lg border border-[#7c6238] px-3 py-2 text-sm"
                        onClick={() => void download("agreement", doc.id)}
                      >
                        {busy === doc.id
                          ? "Preparing…"
                          : `Agreement ${doc.number}`}
                      </button>
                    ))}
                    {rental.invoices.map((doc) => (
                      <button
                        key={doc.id}
                        disabled={busy !== null}
                        className="rounded-lg border border-[#7c6238] px-3 py-2 text-sm"
                        onClick={() => void download("invoice", doc.id)}
                      >
                        {busy === doc.id
                          ? "Preparing…"
                          : `Invoice ${doc.number}`}
                      </button>
                    ))}
                  </div>
                )}
              </article>
            );
          })}
          {tab === "rentals" && (
            <p className="text-sm text-stone-400">
              Only rentals linked to this account appear here. Contact us to
              link an earlier booking.
            </p>
          )}
        </>
      )}
    </section>
  );
}
