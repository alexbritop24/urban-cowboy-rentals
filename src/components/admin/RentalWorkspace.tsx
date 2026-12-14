import { useState, type ReactNode } from "react";
import { ArrowRight } from "lucide-react";
import type { RentalApprovalChecklist as Checklist } from "../../domain/models/rentalApproval";
import { nextRentalStates } from "../../domain/services/rentalTransitions";
import { guideStep } from "../../utils/operatorTools";
import { needsRecordReview } from "../../utils/requestContact";
import { schedule, stageLabel, type DeskRental } from "../../utils/rentalDesk";
import {
  formatDocumentCurrency,
  formatDocumentDate,
  formatDocumentDateTime,
} from "../../utils/documentPresentation";
import RentalApprovalChecklist from "../approval/RentalApprovalChecklist";
import { equipmentPhotos } from "./equipmentPhotos";
import type { QuoteLine } from "../../utils/quoteLines";
import "./rentalWorkspace.css";

const panels = {
  status: "Overview",
  quote: "Quote",
  documents: "Documents",
  agreement: "Billing",
  approval: "Approval",
};
type Panel = keyof typeof panels;
const activity: Record<string, string> = {
  quote_sent: "Mark quote sent",
  deposit_pending: "Await deposit",
  confirmed: "Confirm booking",
  preparing_equipment: "Start preparation",
  pickup_scheduled: "Schedule pickup",
  scheduled_delivery: "Schedule delivery",
  active_rental: "Record handoff",
  return_due: "Mark return due",
  returned: "Record return",
  inspection: "Start inspection",
  completed: "Close rental",
  cancelled: "Cancel rental",
};

interface Props {
  openDocuments?: boolean;
  lifetime?: number;
  request: DeskRental & {
    email: string;
    phone: string;
    notes: string;
    rental_duration: string;
    rental_request_items?: QuoteLine[];
  };
  now: number;
  revision: number;
  updating: boolean;
  onChangeStatus: (status: string) => void;
  onRefresh: () => void;
  contact: ReactNode;
  quote: ReactNode;
  items: ReactNode;
  documents: ReactNode;
  agreement: ReactNode;
  staff: ReactNode;
}

function rentalDate(instant: string | null | undefined, date: string | null) {
  return instant?.includes("T")
    ? formatDocumentDateTime(instant)
    : formatDocumentDate(instant || date);
}

export default function RentalWorkspace({
  request: r,
  openDocuments,
  lifetime,
  now,
  revision,
  updating,
  onChangeStatus,
  onRefresh,
  contact,
  quote,
  items,
  documents,
  agreement,
  staff,
}: Props) {
  const [panel, setPanel] = useState<Panel>(openDocuments ? "documents" : "status");
  const [check, setCheck] = useState<Checklist | null>(null);
  const [attempt, refresh] = useState(0);
  const [target, message] = guideStep(r, check);

  const past = needsRecordReview(r, now);
  const { late, out } = schedule(r, now);
  const image = equipmentPhotos.get(r.equipment_requested);
  const quoted =
    Number(r.quote_amount) > 0 &&
    ["manual", "published"].includes(r.pricing_basis ?? "");
  const actions = nextRentalStates(
    r.status || "new",
    r.approval_status,
    quoted,
  ).filter((s) => s !== (r.status || "new") && (!past || s === "cancelled"));
  const primaryAction =
    target !== "status"
      ? undefined
      : [
          "confirmed",
          "active_rental",
          "returned",
          "inspection",
          "completed",
        ].find((action) => actions.includes(action));
  const moreActions = actions.filter(
    (s) => s !== primaryAction && (s !== "quote_sent" || r.status !== "new"),
  );
  const lines = [...(r.rental_request_items ?? [])].sort(
    (a, b) => a.display_order - b.display_order,
  );
  const open = (name: Panel) => {
    setPanel(name);
    requestAnimationFrame(() =>
      document.getElementById("workspace-" + name)?.focus(),
    );
  };
  const change = (action: string) => {
    if (
      window.confirm(
        activity[action] +
          "? This updates the rental only. No message will be sent.",
      )
    )
      onChangeStatus(action);
  };
  return (
    <article className="rd" aria-label="Request details">
      <header className="rd-summary">
        {image && <img alt="" src={image} />}
        <div>
          <h1>
            {r.equipment_requested}
            {lines.length > 1 &&
            r.equipment_requested === lines[0].equipment_name
              ? " + " + (lines.length - 1) + " more"
              : ""}
          </h1>
          <p>
            {r.business_name && r.business_name + " · "}
            {r.full_name}
            {lifetime !== undefined && <> · {lifetime} lifetime {lifetime === 1 ? "rental" : "rentals"}</>}
            {r.phone && (
              <>
                {" "}
                · <a href={"tel:" + r.phone}>{r.phone}</a>
              </>
            )}
            {r.email && (
              <>
                {" "}
                · <a href={"mailto:" + r.email}>{r.email}</a>
              </>
            )}
          </p>
        </div>
        <span className="uc-pill" data-tone={out ? "out" : "new"}>
          {stageLabel(r.status)}
        </span>
      </header>
      <dl className="rd-facts">
        <div>
          <dt>Start</dt>
          <dd>{rentalDate(r.pickup_date, r.rental_start_date)}</dd>
        </div>
        <div>
          <dt>Return</dt>
          <dd>{rentalDate(r.return_date, r.rental_end_date)}</dd>
        </div>
        <div>
          <dt>Method</dt>
          <dd>{r.fulfillment_type || "To confirm"}</dd>
        </div>
        <div>
          <dt>Quote</dt>
          <dd>
            {quoted && r.quote_amount != null
              ? formatDocumentCurrency(r.quote_amount)
              : "To review"}
          </dd>
        </div>
      </dl>
      {r.availability_status === "conflict" && (
        <p role="alert" className="uc-warn">
          Date conflict. Review the schedule before proceeding.
        </p>
      )}
      {late && (
        <p role="alert" className="uc-warn">
          Return overdue. Contact the customer.
        </p>
      )}
      {past && (
        <p role="alert" className="uc-warn">
          Past request with missing equipment. Review the original agreement and
          invoice. Do not send a new quote.
        </p>
      )}
      <nav className="rd-tabs" aria-label="Rental sections">
        {(Object.keys(panels) as Panel[]).map((key) => (
          <button
            key={key}
            type="button"
            aria-current={panel === key ? "page" : undefined}
            aria-controls={"workspace-" + key}
            onClick={() => setPanel(key)}
          >
            {panels[key]}
          </button>
        ))}
      </nav>
      <select
        className="rd-section-picker"
        aria-label="Rental section"
        value={panel}
        onChange={(event) => setPanel(event.target.value as Panel)}
      >
        {Object.entries(panels).map(([key, label]) => (
          <option key={key} value={key}>
            {label}
          </option>
        ))}
      </select>
      <section id="workspace-status" tabIndex={-1} hidden={panel !== "status"}>
        {!past && (
          <div className="rd-next">
            <div>
              <h2>
                {target === "status" && !actions.length
                  ? "Rental record"
                  : "Next step"}
              </h2>
              <p>{message}</p>
            </div>
            {primaryAction && (
              <button
                className="rd-primary"
                disabled={updating}
                onClick={() => change(primaryAction)}
              >
                {activity[primaryAction]}
              </button>
            )}
            {target !== "status" && (
              <button className="rd-primary" onClick={() => open(target)}>
                {target === "approval"
                  ? "Review requirements"
                  : target === "quote"
                    ? "Review quote"
                    : target === "documents"
                      ? "Open documents"
                      : "Open billing"}{" "}
                <ArrowRight size={16} />
              </button>
            )}
          </div>
        )}
        {r.notes && (
          <p className="my-4 whitespace-pre-wrap">
            <strong>Customer note</strong> · {r.notes}
          </p>
        )}
        {lines.length > 0 && (
          <details className="rd-history">
            <summary>Equipment & dates ({lines.length})</summary>
            {lines.map((line) => (
              <p key={line.display_order}>
                {line.quantity} × {line.equipment_name} ·{" "}
                {formatDocumentDateTime(line.start_date)} –{" "}
                {formatDocumentDateTime(line.end_date)}
              </p>
            ))}
          </details>
        )}
        {contact}
        {moreActions.length > 0 && (
          <details className="rd-history">
            <summary>Update rental</summary>
            <p>
              Record what happened. These buttons do not contact the customer.
            </p>
            <div className="rd-actions">
              {moreActions.map((action) => (
                <button
                  type="button"
                  key={action}
                  disabled={updating}
                  data-cancel={action === "cancelled"}
                  onClick={() => change(action)}
                >
                  {activity[action]}
                </button>
              ))}
            </div>
          </details>
        )}
        <details className="rd-history">
          <summary>Staff notes & details</summary>
          {r.rental_duration && <p>Duration · {r.rental_duration}</p>}
          {staff}
        </details>
      </section>
      <section id="workspace-quote" tabIndex={-1} hidden={panel !== "quote"}>
        {items}
        {past ? (
          <p>Use the original agreement and invoice for this past request.</p>
        ) : (
          quote
        )}
        {!past && r.status === "new" && actions.includes("quote_sent") && (
          <button
            className="rd-secondary"
            disabled={updating}
            onClick={() => change("quote_sent")}
          >
            Mark quote sent
          </button>
        )}
      </section>
      <section
        id="workspace-documents"
        tabIndex={-1}
        hidden={panel !== "documents"}
      >
        {documents}
      </section>
      <section
        id="workspace-agreement"
        tabIndex={-1}
        hidden={panel !== "agreement"}
      >
        {agreement}
      </section>
      <section
        id="workspace-approval"
        tabIndex={-1}
        hidden={panel !== "approval"}
      >
        <RentalApprovalChecklist
          rentalStatus={r.status}
          rentalRequestId={r.id}
          onStateChange={onRefresh}
          onChecklist={setCheck}
          canEditItems={!!items && r.status === "new"}
          onOpen={open}
          revision={revision + "-" + attempt}
          onRetry={() => refresh((n) => n + 1)}
        />
      </section>
    </article>
  );
}
