import { useEffect, useState } from "react";
import { applicationFeatureFlags } from "../../config/featureFlags";
import { supabase } from "../../lib/supabase";

export default function DeskReadiness() {
  const [problems, setProblems] = useState<string[]>([]);
  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const { data, error } = await supabase.rpc("get_rental_desk_readiness");
        if (error || typeof data?.items !== "boolean") throw new Error();
        const messages = [];
        if (!data.items) messages.push("Equipment tracking is off. New requests may be missing equipment.");
        else if (!applicationFeatureFlags.multiItemRentalRequests)
          messages.push("This version cannot edit multiple items. Check the equipment before quoting.");
        if (!["deposit_required","invoice_paid"].includes(data.payment))
          messages.push("The payment rule for approval is missing.");
        if (!data.paymentsReady || !data.contactReady)
          messages.push("Payment or contact recording is unavailable.");
        if (active) setProblems(messages);
      } catch {
        if (active) setProblems(["Rental setup could not be verified."]);
      }
    };
    void refresh();
    const timer = window.setInterval(() => { if (!document.hidden) void refresh(); }, 60000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);
  return problems.length ? (
    <aside role="alert" className="mb-4 rounded-xl border border-amber-400/40 bg-amber-950/50 p-4 text-sm text-amber-100">
      <strong>Check setup before releasing equipment</strong>
      <p className="mt-1">{problems.join(" ")} Keep the request on file and contact support.</p>
    </aside>
  ) : null;
}
