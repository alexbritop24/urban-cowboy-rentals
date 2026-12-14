import { useEffect, useState } from "react";
import { applicationFeatureFlags } from "../../config/featureFlags";
import { supabase } from "../../lib/supabase";

export default function DeskReadiness({ warning }: { warning: string }) {
  const [problems, setProblems] = useState<string[]>([]);
  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const { data, error } = await supabase.rpc("get_rental_desk_readiness");
        if (error || typeof data?.items !== "boolean") throw new Error();
        const messages = [];
        if (data.singleItemTracking !== true)
          messages.push("Single-machine tracking needs verification. Check the equipment line on each request.");
        if (!data.items && applicationFeatureFlags.multiItemRentalRequests)
          messages.push("Multi-item booking is unavailable. Take requests by phone.");
        if (data.items && !applicationFeatureFlags.multiItemRentalRequests)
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
  if (!problems.length && !warning) return null;
  return (
    <aside role="alert" className="mb-3 rounded-lg border border-amber-400/30 bg-amber-950/40 px-4 py-3 text-sm text-amber-100">
      <details>
        <summary className="cursor-pointer font-semibold">
          {problems.length > 0 && "Hold equipment release. Contact support."}
          {warning && " Some records are unavailable. Check totals and Sent mail."}
          <span className="ml-2 underline">Details</span>
        </summary>
        {problems.map(problem => <p key={problem} className="mt-2">{problem}</p>)}
        {warning && <p className="mt-2">{warning}</p>}
      </details>
    </aside>
  );
}
