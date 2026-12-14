import { useEffect, useState } from "react";

import type {
  RentalApprovalCheckKey,
  RentalApprovalChecklist as RentalApprovalChecklistModel,
} from "../../domain/models/rentalApproval";
import {
  approveRentalRequest,
  confirmInitialRentalAvailability,
  loadRentalApprovalChecklist,
  reverseRentalApproval,
} from "../../services/rentalApprovalService";

interface RentalApprovalChecklistProps {
  rentalRequestId: string;
  rentalStatus: string | null;
  canEditItems: boolean;
  onOpen: (panel: "documents" | "agreement" | "quote") => void;
  revision: string;
  onRetry: () => void;
  onChecklist?: (state: RentalApprovalChecklistModel | null) => void;
  onStateChange?: (state: RentalApprovalChecklistModel) => void;
}

const labels: Record<RentalApprovalCheckKey, string> = {
  item_data_complete: "Equipment and dates",
  initial_availability: "Equipment availability",
  driver_license: "Driver license uploaded",
  driver_license_verification: "Utah license reviewed",
  insurance: "Insurance uploaded",
  insurance_verification: "Insurance reviewed",
  card_authorization: "Card authorization",
  acceptance: "Customer agreement",
  agreement_final: "Agreement finalized",
  payment_requirement: "Payment setup",
  final_availability: "Final availability check",
};

// Preserve unknown server messages so new or unexpected conditions stay visible.
const plainReasons: Record<string, string> = {
  "Authoritative item data is complete.":
    "Equipment, dates, and quantity are complete.",
  "Equipment items require valid resource identity, dates, and quantity.":
    "Check the equipment, rental dates, and quantity.",
  "Initial availability has not been confirmed.":
    "Check that the equipment is available for these dates.",
  "Initial availability confirmation is stale.":
    "The rental details changed. Check availability again.",
  "The latest initial availability check found a conflict.":
    "The equipment conflicts with another rental. Review the dates.",
  "Initial availability matches the current schedule.":
    "The equipment was available when last checked.",
  "A current driver license is required before Utah verification.":
    "Upload the customer's current license before reviewing it.",
  "The current driver license is manually verified as Utah-issued.":
    "The uploaded license was reviewed and verified as Utah-issued.",
  "The current driver license requires a new Utah verification review.":
    "Review the current license again.",
  "The current driver license was rejected.":
    "The uploaded license was rejected.",
  "Agreement credit-card authorization is required.":
    "Record the customer's actual card authorization in the agreement.",
  "Credit-card authorization was acknowledged in the Agreement.":
    "The customer's card authorization is recorded in the agreement.",
  "Customer acceptance evidence must match the Agreement snapshot.":
    "Record the customer's actual acceptance of this version of the agreement.",
  "Customer acceptance matches the Agreement snapshot.":
    "The customer's acceptance is recorded for this version of the agreement.",
  "The immutable Agreement is finalized.":
    "The agreement has been finalized and locked.",
  "Payment requirement has not been configured.":
    "The payment rule is not set up yet. Contact the administrator.",
  "Final availability is checked transactionally during approval.":
    "The system checks availability again when you approve the rental.",
  "Final availability was revalidated in the approval transaction.":
    "Availability was checked again when the rental was approved.",
  "The latest final availability revalidation found a conflict.":
    "The final check found a scheduling conflict.",
  "Approval was reversed; reapproval requires a new final check.":
    "Approval was reversed. Availability will be checked again before reapproval.",
};

const errorMessage = (error: unknown): string =>
  error instanceof Error && error.message
    ? error.message
    : "The Approval workflow could not complete the action.";

export default function RentalApprovalChecklist({
  rentalRequestId,
  rentalStatus,
  onChecklist,
  onOpen,
  revision,
  onRetry,
  canEditItems,
  onStateChange,
}: RentalApprovalChecklistProps) {
  const [loaded, setLoaded] = useState<{
    revision: string;
    data: RentalApprovalChecklistModel;
  } | null>(null);
  const checklist = loaded?.revision === revision ? loaded.data : null;
  useEffect(() => {
    onChecklist?.(checklist);
    return () => onChecklist?.(null);
  }, [checklist, onChecklist]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"initial" | "approve" | "reverse" | null>(
    null,
  );
  const [notice, setNotice] = useState("");

  const applyChecklist = (
    next: RentalApprovalChecklistModel,
    notifyParent = true,
  ) => {
    if (next.rentalRequestId !== rentalRequestId)
      throw new Error("Could not verify this rental.");
    setLoaded({ revision, data: next });
    if (notifyParent) onStateChange?.(next);
  };

  useEffect(() => {
    let active = true;
    loadRentalApprovalChecklist(rentalRequestId)
      .then((next) => {
        if (active) {
          applyChecklist(next, false);
          setNotice("");
        }
      })
      .catch((error) => {
        if (active) setNotice(errorMessage(error));
      });
    return () => {
      active = false;
    };
    // The callback is notification-only and does not own loading.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rentalRequestId, revision]);

  const run = async (action: "initial" | "approve" | "reverse") => {
    setBusy(action);
    setNotice("");
    try {
      const result =
        action === "initial"
          ? await confirmInitialRentalAvailability(rentalRequestId, note)
          : action === "approve"
            ? await approveRentalRequest(rentalRequestId, note)
            : await reverseRentalApproval(rentalRequestId, note);
      applyChecklist(result.checklist);
      setNotice(result.message);
      if (result.succeeded) setNote("");
    } catch (error) {
      setNotice(errorMessage(error));
      setLoaded(null);
      try {
        applyChecklist(await loadRentalApprovalChecklist(rentalRequestId));
      } catch {
        setNotice("Could not verify this rental. Refresh before trying again.");
      }
    } finally {
      setBusy(null);
    }
  };

  if (!checklist)
    return notice ? (
      <div role="alert">
        <p>Approval unavailable. Keep the equipment on hold.</p>
        <button
          className="rd-secondary"
          onClick={() => {
            setNotice("");
            onRetry();
          }}
        >
          Retry checks
        </button>
        <details className="rd-history">
          <summary>Support details</summary>
          {notice}
        </details>
      </div>
    ) : (
      <p role="status">Checking requirements…</p>
    );

  const { actions, checks, approvalState } = checklist;
  const missing = (key: RentalApprovalCheckKey) =>
    !checks.some((c) => c.key === key && c.state === "pass");
  const reason = (key: RentalApprovalCheckKey) => {
    const text = checks.find((c) => c.key === key)?.reason ?? "";
    return plainReasons[text] ?? text;
  };
  const files = [
    missing("driver_license")
      ? "Upload Utah license"
      : missing("driver_license_verification")
        ? "Review Utah license"
        : "",
    missing("insurance")
      ? "Upload insurance"
      : missing("insurance_verification")
        ? "Review insurance"
        : "",
  ].filter(Boolean);
  const agreement = [
    missing("card_authorization") && "Card authorization",
    missing("acceptance") && "Customer acceptance",
    missing("agreement_final") && "Finalize agreement",
  ].filter(Boolean);
  const setup =
    checklist.paymentPolicy === "unconfigured" ||
    checks.some(
      (c) =>
        c.key === "payment_requirement" && c.state === "configuration_required",
    );
  const approved = approvalState === "approved";
  const canApprove =
    actions.canApprove &&
    !approved &&
    !setup &&
    checks.every((c) => c.key === "final_availability" || c.state === "pass");
  const conflict = checks.some(
    (c) => c.key === "final_availability" && c.state === "fail",
  );
  const button = (
    action: "approve" | "initial" | "reverse",
    label: string,
    primary = false,
  ) => (
    <button
      type="button"
      disabled={busy !== null}
      className={primary ? "rd-primary" : "rd-secondary"}
      onClick={() => {
        if (
          action === "approve" &&
          !window.confirm(
            "Approve this rental after the final availability check?",
          )
        )
          return;
        if (
          action === "reverse" &&
          !window.confirm("Reverse approval for this rental?")
        )
          return;
        void run(action);
      }}
    >
      {busy === action ? "Saving…" : label}
    </button>
  );
  return (
    <section aria-label="Approval requirements">
      <h2>
        {approved
          ? "Rental approved"
          : approvalState === "legacy_unverified"
            ? "Older rental · approval unverified"
            : approvalState === "reversed"
              ? "Approval reversed"
              : canApprove && !conflict
                ? "Ready for approval"
                : "Before approval"}
      </h2>
      {!approved && (
        <p className="mt-1 text-sm text-stone-300">
          Availability is checked again when you approve.
        </p>
      )}
      {conflict && (
        <p role="alert" className="uc-warn">
          {reason("final_availability")}
        </p>
      )}
      {missing("item_data_complete") ? (
        <div className="rd-check">
          <div>
            <strong>Equipment & dates</strong>
            <p>{reason("item_data_complete")}</p>
          </div>
          {canEditItems ? (
            <button onClick={() => onOpen("quote")}>Review equipment →</button>
          ) : (
            <p>Contact support to verify this schedule.</p>
          )}
        </div>
      ) : (
        missing("initial_availability") && (
          <div className="rd-check">
            <div>
              <strong>Availability</strong>
              <p>{reason("initial_availability")}</p>
            </div>
            {actions.canConfirmInitial &&
              button("initial", "Check availability")}
          </div>
        )
      )}
      {files.length > 0 && (
        <div className="rd-check">
          <div>
            <strong>Documents</strong>
            <p>{files.join(" · ")}</p>
          </div>
          <button onClick={() => onOpen("documents")}>Open documents →</button>
        </div>
      )}
      {agreement.length > 0 && (
        <div className="rd-check">
          <div>
            <strong>Agreement</strong>
            <p>{agreement.join(" · ")}</p>
          </div>
          <button onClick={() => onOpen("agreement")}>Open billing →</button>
        </div>
      )}
      {missing("payment_requirement") && (
        <div className="rd-check">
          <div>
            <strong>{setup ? "Payment setup" : "Payment"}</strong>
            <p className={setup ? "text-amber-200" : ""}>
              {setup
                ? "Contact support to set the payment rule. Keep equipment on hold."
                : reason("payment_requirement")}
            </p>
          </div>
          {!setup && (
            <button onClick={() => onOpen("agreement")}>View billing →</button>
          )}
        </div>
      )}
      {notice && (
        <p role="status" className="mt-3 text-sm text-amber-100">
          {notice}
        </p>
      )}
      <details className="rd-history">
        <summary>All checks ({checks.length})</summary>
        <ul className="rd-checks">
          {checks.map((check) => (
            <li key={check.key}>
              <strong>
                {labels[check.key]} · {check.state.replaceAll("_", " ")}
              </strong>
              <p>{reason(check.key)}</p>
            </li>
          ))}
        </ul>
        {actions.canConfirmInitial &&
          !missing("initial_availability") &&
          button("initial", "Recheck availability")}
      </details>
      <details className="rd-history">
        <summary>{note ? "Edit note" : "Add a note"}</summary>
        <textarea
          aria-label="Approval note"
          rows={2}
          maxLength={2000}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder="Note for the next check or approval action"
          className="mt-3 w-full rounded-lg border border-stone-600 p-3"
        />
      </details>
      {canApprove && (
        <div className="mt-3">{button("approve", "Approve rental", true)}</div>
      )}
      {actions.canReverse && !["active_rental", "return_due", "returned", "inspection", "completed"].includes(rentalStatus ?? "") && <div>{button("reverse", "Reverse approval")}</div>}
    </section>
  );
}
