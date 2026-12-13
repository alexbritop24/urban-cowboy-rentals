import { useState } from "react";
import { supabase } from "../../lib/supabase";
import { formatDocumentDateTime } from "../../utils/documentPresentation";

import type { Contact } from "../../utils/requestContact";

export default function RequestContact({ id, contact, onConfirmed }: {
  id: string; contact?: Contact | null; onConfirmed: (contact: Contact) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const confirm = async (method: Contact["method"]) => {
    if (busy || contact) return;
    if (!window.confirm(method === "spoke" ? "Confirm you spoke with this customer?" :
      "Confirm you checked Sent mail for this customer and request? This records the check only.")) return;
    setBusy(true);
    setError(false);
    try {
      const { data, error } = await supabase.rpc("confirm_request_contact", {
        request_key: id, contact_method: method,
      });
      if (error || !data?.created_at || !["sent_mail","spoke"].includes(data.method)) throw new Error();
      onConfirmed(data);
    } catch { setError(true); }
    finally { setBusy(false); }
  };
  return <section className="mt-5 rounded-xl border border-amber-400/40 p-4 text-sm text-[#fff7ed]">
    {contact ? <p role="status">Staff recorded {contact.method === "spoke" ? "a conversation" : "a Sent mail check"} · {formatDocumentDateTime(contact.created_at, "")}</p> :
      <>
        <h3 className="text-lg font-bold text-[#ffd06b]">Check customer contact</h3>
        <p className="my-3">Check Sent mail and the request details before following up. If unsure, call the customer. These buttons only record your check. They send nothing and cannot verify inbox delivery.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} className="rounded-lg border p-3" onClick={() => confirm("sent_mail")}>I found the sent email</button>
          <button type="button" disabled={busy} className="rounded-lg border p-3" onClick={() => confirm("spoke")}>I spoke with the customer</button>
        </div>
        {error && <p role="alert">Save unconfirmed. Refresh and check the record before retrying.</p>}
      </>}
  </section>;
}
