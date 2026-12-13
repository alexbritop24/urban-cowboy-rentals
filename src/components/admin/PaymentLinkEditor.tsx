import { useState } from "react";
import { supabase } from "../../lib/supabase";

function validLink(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

export default function PaymentLinkEditor({ id, saved, onSave }: {
  id: string;
  saved: string | null;
  onSave: (value: string | null) => void;
}) {
  const [value, setValue] = useState(saved ?? "");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const link = value.trim();
  const button = "rounded-lg border border-[#786655] px-4 py-2 text-sm font-semibold disabled:opacity-50";
  return <section className="mt-5">
    <label className="block text-sm font-semibold">Square payment link
      <input className="mt-2 block w-full rounded-xl border border-[#786655] bg-black/40 p-3"
        type="url" value={value} disabled={busy} placeholder="Paste a verified HTTPS link"
        onChange={event => {setValue(event.target.value); setMessage("");}} />
    </label>
    <p className="my-3 text-sm text-[#d3c6b8]">Check the destination before sharing. Saving a link does not send it or change payment status.</p>
    <div className="flex flex-wrap gap-2">
      <button className={button} type="button" disabled={busy || link === (saved ?? "")}
        onClick={async () => {
          if (link && !validLink(link)) {setMessage("Enter a valid HTTPS link."); return;}
          setBusy(true);
          try {
            const update = supabase.from("rental_requests").update({payment_link: link || null}).eq("id", id);
            const {data, error} = await (saved === null ? update.is("payment_link", null) : update.eq("payment_link", saved))
              .select("payment_link").single();
            if (error || !data) throw new Error();
            onSave(data.payment_link);
            setMessage(link ? "Link saved." : "Link removed.");
          } catch {setMessage("Save failed or the link changed. Refresh and check before sharing.");}
          finally {setBusy(false);}
        }}>{busy ? "Saving…" : link ? "Save link" : "Remove link"}</button>
      {saved && saved === link && validLink(saved) && <>
        <button type="button" className={button} onClick={async () => {
          try {await navigator.clipboard.writeText(saved); setMessage("Link copied.");}
          catch {setMessage("Select and copy the link manually.");}
        }}>Copy link</button>
        <a className={button} href={saved} target="_blank" rel="noreferrer">Open link</a>
      </>}
    </div>
    <p role="status" className="mt-2 text-sm">{message}</p>
  </section>;
}
