import { useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { supabase } from "../../lib/supabase";
import { loadContact, type RenterContact } from "../../services/renterProfile";

const input =
  "mt-1 block w-full rounded-lg border border-[#786655] bg-[#14120f] px-3 py-3 text-base";
export default function RenterProfile({ user }: { user: User }) {
  const [contact, setContact] = useState<RenterContact>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    let active = true;
    void loadContact(user)
      .then((result) => {
        if (!active) return;
        if (result.available) setContact(result.contact);
        else
          setError(
            "Saved details are unavailable. You can still enter them when booking.",
          );
      })
      .catch(() => {
        if (active) setError("Could not load your profile. Please try again.");
      });
    return () => {
      active = false;
    };
  }, [user]);
  return (
    <section className="space-y-4">
      <h2 className="text-xl font-bold">My profile</h2>
      <p className="text-sm text-stone-300">
        Save your contact details for future requests. Existing rentals will
        keep their original details.
      </p>
      {contact && (
        <form
          className="grid gap-4 sm:grid-cols-2"
          onChange={() => setSaved(false)}
          onSubmit={async (e) => {
            e.preventDefault();
            if (busy) return;
            setBusy(true);
            setError("");
            setSaved(false);
            try {
              if (
                !contact.fullName.trim() ||
                !/^\d{10,15}$/.test(contact.phone.replace(/[ ().+-]/g, ""))
              )
                throw new Error();
              const { error } = await supabase.rpc("save_my_renter_profile", {
                renter_name: contact.fullName,
                renter_phone: contact.phone,
                business: contact.businessName,
              });
              if (error) throw error;
              setSaved(true);
            } catch {
              setError(
                "Could not save. Check your name and phone number, then try again.",
              );
            } finally {
              setBusy(false);
            }
          }}
        >
          <label>
            Full name
            <input
              autoComplete="name"
              className={input}
              required
              disabled={busy}
              maxLength={150}
              value={contact.fullName}
              onChange={(e) =>
                setContact({ ...contact, fullName: e.target.value })
              }
            />
          </label>
          <label>
            Phone number
            <input
              autoComplete="tel"
              type="tel"
              className={input}
              required
              disabled={busy}
              maxLength={24}
              value={contact.phone}
              onChange={(e) =>
                setContact({ ...contact, phone: e.target.value })
              }
            />
          </label>
          <label className="sm:col-span-2">
            Legal business name (optional)
            <input
              autoComplete="organization"
              disabled={busy}
              className={input}
              maxLength={200}
              value={contact.businessName}
              onChange={(e) =>
                setContact({ ...contact, businessName: e.target.value })
              }
            />
          </label>
          <button
            disabled={busy}
            className="justify-self-start rounded-lg bg-[#f4b000] px-5 py-3 font-bold text-black"
          >
            {busy ? "Saving…" : "Save profile"}
          </button>
        </form>
      )}
      {saved && <p role="status">Saved for your next rental.</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
