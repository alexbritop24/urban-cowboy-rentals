import { useState } from "react";
import { supabase } from "../../lib/supabase";
import { validateRentalDocumentFile } from "../../domain/validators/rentalDocumentValidators";
const labels = {
  driver_license: "Utah driver’s license",
  insurance: "Proof of insurance",
};
type Kind = keyof typeof labels;
export type Slots = Record<
  Kind,
  { canUpload: boolean; state: "pending" | "missing" | "verified" | "rejected" }
>;
const copy = {
  pending: "Waiting for review",
  verified: "Accepted",
  missing: "Needed",
  rejected: "Replacement needed",
};
export const uploadsEnabled =
  import.meta.env.VITE_ENABLE_CUSTOMER_DOCUMENT_UPLOADS === "true";
export default function CustomerUploads({
  id,
  slots,
  refresh,
}: {
  id: string;
  slots: Slots;
  refresh: () => void;
}) {
  const [busy, setBusy] = useState<Kind>();
  const [message, setMessage] = useState("");
  const [received, setReceived] = useState<Partial<Record<Kind, Slots[Kind]>>>(
    {},
  );
  async function upload(kind: Kind, file: File) {
    if (busy) return;
    setBusy(kind);
    setMessage("");
    try {
      await validateRentalDocumentFile({
        name: file.name,
        type: file.type,
        size: file.size,
        source: file,
        readSignature: async () =>
          new Uint8Array(await file.slice(0, 8).arrayBuffer()),
      });
    } catch {
      setMessage("Choose a PDF, JPG or PNG up to 10 MB.");
      setBusy(undefined);
      return;
    }
    try {
      const body = new FormData();
      body.set("file", file);
      body.set("documentType", kind);
      body.set("rentalRequestId", id);
      const { data, error } = await supabase.functions.invoke(
        "customer-rental-documents",
        { body },
      );
      if (error || data?.received !== true) throw new Error();
      setReceived((old) => ({ ...old, [kind]: slots[kind] }));
      setMessage(
        "File received for staff review. Your rental still needs approval.",
      );
      refresh();
    } catch {
      setMessage(
        "Couldn’t confirm the upload. Refresh before retrying or contact us for help.",
      );
    } finally {
      setBusy(undefined);
    }
  }
  return (
    <div className="mt-4">
      <p className="text-sm text-stone-300">
        {uploadsEnabled
          ? "Only upload current documents for this rental. Staff will review them. PDF, JPG or PNG up to 10 MB."
          : "Contact us to arrange document review."}
      </p>
      {(Object.keys(labels) as Kind[]).map((kind) => {
        const slot = slots[kind];
        const sent = received[kind] === slot;
        return (
          <div
            key={kind}
            className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-stone-700 pt-4"
          >
            <div>
              <p className="font-semibold">{labels[kind]}</p>
              <p className="text-sm text-stone-300">
                {sent ? copy.pending : copy[slot.state]}
              </p>
            </div>
            {uploadsEnabled && slot.canUpload && !sent && (
              <label className="relative cursor-pointer rounded-lg border border-[#967342] px-4 py-2 font-bold text-[#ffcd65] focus-within:ring-2">
                {busy === kind
                  ? "Uploading…"
                  : slot.state === "rejected"
                    ? "Replace file"
                    : "Upload"}
                <input
                  aria-label={"Upload " + labels[kind]}
                  className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                  type="file"
                  disabled={!!busy}
                  accept=".pdf,.jpg,.jpeg,.png"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file) void upload(kind, file);
                  }}
                />
              </label>
            )}
            {slot.state === "rejected" && !sent && (
              <p className="w-full text-sm text-amber-200">
                Please provide a clear, current copy. Contact us if you need
                help.
              </p>
            )}
            {uploadsEnabled &&
              !slot.canUpload &&
              ["missing", "rejected"].includes(slot.state) && (
                <p className="text-sm">Contact us to update this file.</p>
              )}
          </div>
        );
      })}
      <p role="status" className="mt-3 text-sm">
        {message}
      </p>
    </div>
  );
}
