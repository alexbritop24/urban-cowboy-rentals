import { bookingAlertLabel } from "../../utils/bookingAlerts";
import { ChevronRight, Package } from "lucide-react";
import { Link } from "react-router-dom";
import { equipmentPhotos } from "./equipmentPhotos";
import { formatDocumentCurrency } from "../../utils/documentPresentation";
import {
  dateLabel,
  localDay,
  nextAction,
  schedule,
  type DeskRental,
} from "../../utils/rentalDesk";
import { needsContact, needsRecordReview } from "../../utils/requestContact";

const short = (value: string, year: boolean) =>
  dateLabel(value, {
    month: "short",
    day: "numeric",
    year: year ? "numeric" : undefined,
  });
export default function RentalRequestQueue({
  requests,
  now,
}: {
  requests: DeskRental[];
  now: number;
}) {
  const thisYear = localDay(new Date(now).toISOString()).slice(0, 4);
  return (
    <>
      <div className="uc-row uc-head" aria-hidden="true">
        <span>Customer & equipment</span>
        <span>Rental period</span>
        <span>Status</span>
        <span>Payment</span>
        <span>Next action</span>
      </div>
      <ul aria-label="Rental requests">
        {requests.map((r) => {
          const { start, end, late, out } = schedule(r, now);
          const showYear = [start, end].some(
            (day) => day && !day.startsWith(thisYear),
          );
          const image = equipmentPhotos.get(r.equipment_requested);
          const name = r.business_name || r.full_name;
          const status = (r.status || "new").replaceAll("_", " ");
          return (
            <li key={r.id}>
              <Link
                className="uc-row"
                to={"/admin?request=" + encodeURIComponent(r.id)}
              >
                <div className="uc-equipment">
                  {image ? (
                    <img loading="lazy" alt="" src={image} />
                  ) : (
                    <Package size={26} />
                  )}
                  <div>
                    <strong>{name}</strong>
                    <small>{r.equipment_requested}</small>
                    {r.business_name && <small>{r.full_name}</small>}
                  </div>
                </div>
                <div>
                  {short(start, showYear)} – {short(end, showYear)}
                  <small>{r.fulfillment_type || "Method pending"}</small>
                </div>
                <div>
                  <span
                    className="uc-pill"
                    data-tone={
                      late
                        ? "late"
                        : out
                          ? "out"
                          : status === "new"
                            ? "new"
                            : "other"
                    }
                  >
                    {late ? "Overdue" : out ? "On rent" : status}
                  </span>
                  {["urgent", "high"].includes(r.priority ?? "") && (
                    <small className="uc-warn">{r.priority} priority</small>
                  )}
                  {r.availability_status === "conflict" && (
                    <small className="uc-warn">Date conflict</small>
                  )}
                </div>
                <div className="capitalize" data-payment={r.payment_status}>
                  {r.payment_status?.replaceAll("_", " ") || "Unknown"}
                  {!!r.quote_amount &&
                    ["manual", "published"].includes(r.pricing_basis ?? "") && (
                      <small>
                        Quote {formatDocumentCurrency(r.quote_amount)}
                      </small>
                    )}
                </div>
                <div className="uc-action">
                  <div>
                    {needsRecordReview(r, now) ? "Review past request" : nextAction(r, now)}
                    {needsContact(r, now) && <small>Check customer contact</small>}
                    {needsContact(r, now) && r.booking_alerts && (
                      <small className="uc-warn">{bookingAlertLabel(r.booking_alerts, now)}</small>
                    )}
                  </div>
                  <ChevronRight size={16} />
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
    </>
  );
}
