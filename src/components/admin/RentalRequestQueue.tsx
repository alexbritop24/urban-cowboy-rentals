import { ChevronRight, Package } from "lucide-react";
import { Link } from "react-router-dom";
import catalog from "../../data/publicRentalCatalog.json";
import { formatDocumentCurrency } from "../../utils/documentPresentation";
import {
  dateLabel,
  nextAction,
  schedule,
  type DeskRental,
} from "../../utils/rentalDesk";
import { needsContact } from "../../utils/requestContact";

const photos = new Map(
  catalog.map((item) => [item.name, "/rental-thumbnails/" + item.id + ".webp"]),
);
const short = (value: string) =>
  dateLabel(value, { month: "short", day: "numeric", year: "2-digit" });
export default function RentalRequestQueue({
  requests,
  now,
}: {
  requests: DeskRental[];
  now: number;
}) {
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
          const image = photos.get(r.equipment_requested);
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
                  {short(start)} – {short(end)}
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
                <div className="capitalize">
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
                    {nextAction(r, now)}
                    {needsContact(r) && <small>Check customer contact</small>}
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
