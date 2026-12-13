import { useRef, useState } from "react";

import {
  recordPayment,
  type PaymentMethod,
} from "../../services/paymentService";
import type { Invoice } from "../../types/invoice";

interface PaymentSectionProps {
  invoice: Invoice;
  onInvoiceUpdated: (invoice: Invoice) => void;
  onPaymentRecorded: () => void;
}

export default function PaymentSection({
  invoice,
  onInvoiceUpdated,
  onPaymentRecorded,
}: PaymentSectionProps) {
  const [amount, setAmount] = useState("");
  const [paymentMethod, setPaymentMethod] =
    useState<PaymentMethod>("cash");
  const [referenceNumber, setReferenceNumber] = useState("");
  const [notes, setNotes] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [message, setMessage] = useState("");

  const key = "ucr:pending-payment:" + invoice.id;
  const [uncertain, setUncertain] = useState(() => {
    try { return Boolean(sessionStorage.getItem(key)); } catch { return false; }
  });
  const submitting = useRef(false);
  const balance = Number(invoice.balance_due || 0);
  const canRecordPayment =
    invoice.status !== "draft" &&
    invoice.status !== "cancelled" &&
    invoice.status !== "void" &&
    balance > 0;

  const handleRecordPayment = async () => {
    const paymentAmount = Number(amount);

    if (submitting.current || !canRecordPayment) return;
    if (!/^\d+(?:\.\d{1,2})?$/.test(amount.trim()) || paymentAmount <= 0 || paymentAmount > balance) {
      setMessage("Enter a positive amount up to the remaining balance, with at most two decimal places.");
      return;
    }
    if (paymentMethod !== "cash" && !referenceNumber.trim()) {
      setMessage("Enter the receipt reference. Never enter a card number.");
      return;
    }
    submitting.current = true;
    setIsSaving(true);
    setMessage("");

    try {
      // Persist only an opaque operation ID across a lost response or tab reload.
      const operationId = sessionStorage.getItem(key) ?? crypto.randomUUID();
      sessionStorage.setItem(key, operationId);
      const result = await recordPayment({
        operationId,
        invoiceId: invoice.id,
        amount: paymentAmount,
        paymentMethod,
        referenceNumber,
        notes,
      });

      sessionStorage.removeItem(key);
      setUncertain(false);
      onInvoiceUpdated(result.invoice);
      onPaymentRecorded();

      setAmount("");
      setReferenceNumber("");
      setNotes("");
      setMessage("Payment recorded successfully.");
    } catch (error) {
      setUncertain(true);
      const detail = error instanceof Error ? error.message : "Recording could not be confirmed.";
      setMessage(detail + " Check payment history before retrying the same receipt.");
    } finally {
      submitting.current = false;
      setIsSaving(false);
    }
  };

  return (
    <section className="document-no-print rounded-3xl border border-yellow-500/10 bg-black/25 p-6">
      <div className="mb-6">
        <p className="text-xs font-black uppercase tracking-[0.18em] text-[#f4b000]">
          Payments
        </p>

        <h2 className="mt-2 text-2xl font-black text-[#fff7ed]">
          Record Payment
        </h2>

        <p className="mt-2 text-sm text-[#b8a99a]">
          Remaining balance: ${balance.toFixed(2)}
        </p>
      </div>

      <div className="grid gap-5 md:grid-cols-2">
        <div>
          <label className="mb-2 block text-xs font-black uppercase tracking-[0.14em] text-[#8f8577]">
            Amount
          </label>

          <input
            type="number"
            min="0.01"
            max={balance}
            step="0.01"
            aria-label="Payment amount"
            value={amount}
            disabled={!canRecordPayment || isSaving}
            onChange={(event) => setAmount(event.target.value)}
            placeholder="0.00"
            className="w-full rounded-2xl border border-yellow-500/10 bg-black/40 px-4 py-3 text-[#fff7ed] outline-none focus:border-yellow-500/40 disabled:cursor-not-allowed disabled:opacity-50"
          />
        </div>

        <div>
          <label className="mb-2 block text-xs font-black uppercase tracking-[0.14em] text-[#8f8577]">
            Payment Method
          </label>

          <select
            aria-label="Payment method"
            value={paymentMethod}
            disabled={!canRecordPayment || isSaving}
            onChange={(event) =>
              setPaymentMethod(event.target.value as PaymentMethod)
            }
            className="w-full rounded-2xl border border-yellow-500/10 bg-black/40 px-4 py-3 text-[#fff7ed] outline-none focus:border-yellow-500/40 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <option value="cash">Cash</option>
            <option value="card">Card</option>
            <option value="check">Check</option>
            <option value="ach">ACH</option>
            <option value="square">Square</option>
            <option value="stripe">Stripe</option>
            <option value="other">Other</option>
          </select>
        </div>

        <div>
          <label className="mb-2 block text-xs font-black uppercase tracking-[0.14em] text-[#8f8577]">
            Receipt reference {paymentMethod === "cash" ? "(optional)" : "(required)"}
          </label>

          <input
            type="text"
            aria-label="Receipt reference"
            required={paymentMethod !== "cash"}
            maxLength={200}
            value={referenceNumber}
            disabled={!canRecordPayment || isSaving}
            onChange={(event) => setReferenceNumber(event.target.value)}
            placeholder="Check, transaction, or receipt number"
            className="w-full rounded-2xl border border-yellow-500/10 bg-black/40 px-4 py-3 text-[#fff7ed] outline-none focus:border-yellow-500/40 disabled:cursor-not-allowed disabled:opacity-50"
          />
        </div>

        <div>
          <label className="mb-2 block text-xs font-black uppercase tracking-[0.14em] text-[#8f8577]">
            Notes
          </label>

          <input
            type="text"
            aria-label="Payment notes"
            maxLength={2000}
            value={notes}
            disabled={!canRecordPayment || isSaving}
            onChange={(event) => setNotes(event.target.value)}
            placeholder="Optional payment notes"
            className="w-full rounded-2xl border border-yellow-500/10 bg-black/40 px-4 py-3 text-[#fff7ed] outline-none focus:border-yellow-500/40 disabled:cursor-not-allowed disabled:opacity-50"
          />
        </div>
      </div>

      {uncertain && canRecordPayment && (
        <aside className="mt-4 text-sm text-[#ffd98a]">
          Refresh and check payment history before continuing. Retry the same receipt only if missing.
          <button type="button" className="mt-2 block underline" disabled={isSaving}
            onClick={() => {
              if (!window.confirm("Have you checked the saved receipt and balance? Continue only for a separate payment.")) return;
              try { sessionStorage.removeItem(key); }
              catch { setMessage("Session storage is unavailable. Do not record another payment."); return; }
              setUncertain(false);
              setAmount("");
              setNotes("");
              setReferenceNumber("");
              setMessage("Ready for a separate receipt.");
            }}>I reconciled the prior receipt. Start a separate payment</button>
        </aside>
      )}
      <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p role="status" className="text-sm font-bold text-[#b8a99a]">
          {message ||
            (!canRecordPayment
              ? balance <= 0
                ? "This invoice has been paid in full."
                : "Issue the invoice before recording payments."
              : "")}
        </p>

        <button
          type="button"
          onClick={handleRecordPayment}
          disabled={!canRecordPayment || isSaving}
          className="rounded-full bg-[#f4b000] px-6 py-4 text-sm font-black uppercase tracking-[0.1em] text-black transition hover:bg-[#f59e0b] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isSaving ? "Recording..." : "Record Payment"}
        </button>
      </div>
    </section>
  );
}
