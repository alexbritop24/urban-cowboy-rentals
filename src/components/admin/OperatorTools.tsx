import { equipmentPhotos } from "./equipmentPhotos";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronLeft, ChevronRight, ArrowUpRight } from "lucide-react";
import { supabase } from "../../lib/supabase";
import catalog from "../../data/publicRentalCatalog.json";
import {
  dateLabel,
  localDay,
  shiftDay,
  type DeskRental,
} from "../../utils/rentalDesk";
import {
  formatDocumentCurrency as money,
  formatDocumentDateTime,
} from "../../utils/documentPresentation";
import {
  buildFleet,
  openBalances,
  guideStep,
  type FleetRecord,
  type Balance,
} from "../../utils/operatorTools";
import type { RentalApprovalChecklist } from "../../domain/models/rentalApproval";

const fields =
  "equipment_id,equipment_name,serial_number,quantity,start_date,end_date";
async function readFleet() {
  const { data, error, count } = await supabase
    .from("rental_requests")
    .select(
      "id,status,approval_status,full_name,business_name,equipment_requested,rental_request_items(" +
        fields +
        "),rental_agreements(status,agreement_items(" +
        fields +
        "))",
      { count: "exact" },
    )
    .or("is_test_data.is.null,is_test_data.eq.false")
    .not("status", "in", "(cancelled,completed,returned,inspection)")
    .order("id");
  if (error || !data || count !== data.length) throw new Error();
  return data as unknown as FleetRecord[];
}
async function readBalances() {
  const { data, error, count } = await supabase
    .from("invoices")
    .select(
      "id,invoice_number,customer_name,business_name,balance_due,amount_paid,currency,status,due_at,rental_request_id,rental_requests(is_test_data)",
      { count: "exact" },
    )
    .in("status", ["issued", "partially_paid", "overdue"])
    .order("id");
  if (error || !data || count !== data.length) throw new Error();
  return data as unknown as Balance[];
}
export function Records<T>({
  refreshLabel = "Refresh",
  load,
  children,
}: {
  refreshLabel?: string;
  load: () => Promise<T[]>;
  children: (rows: T[]) => React.ReactNode;
}) {
  const [rows, setRows] = useState<T[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let active = true;
    load()
      .then((data) => {
        if (active) setRows(data);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [load, version]);
  return (
    <>
      <button
        className="op-refresh"
        aria-label={refreshLabel}
        disabled={!rows && !failed}
        onClick={() => {
          setRows(null);
          setFailed(false);
          setVersion((n) => n + 1);
        }}
      >
        Refresh
      </button>
      {failed ? (
        <p role="alert">
          Could not load the complete list. Refresh before making a decision.
        </p>
      ) : rows ? (
        children(rows)
      ) : (
        <p role="status">Loading records…</p>
      )}
    </>
  );
}

function CalendarGrid({ rows, now }: { rows: FleetRecord[]; now: number }) {
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState("");
  const [filter, setFilter] = useState("");
  const today = new Date(now).toISOString().slice(0, 10);
  const days = Array.from({ length: 7 }, (_, i) =>
    shiftDay(today, offset * 7 + i),
  );
  const { machines, review } = buildFleet(
    rows,
    catalog.filter((c) => c.status === "active"),
    now,
  );
  const filtered = machines.filter((m) =>
    [m.name, m.serial]
      .join(" ")
      .toLowerCase()
      .includes(filter.trim().toLowerCase()),
  );
  const move = (n: number) => {
    setOffset(n);
    setSelected("");
  };
  const label = (d: string) => dateLabel(d, { month: "short", day: "numeric" });
  return (
    <>
      <p>
        UTC dates include the return day. Check Utah times in each rental and
        verify availability before booking.
      </p>
      {review.length > 0 && (
        <details className="op-review">
          <summary>
            Review {review.length} incomplete or ambiguous schedules
          </summary>
          {review.map((r) => (
            <Link key={r.id} to={"/admin?request=" + r.id}>
              {r.equipment_requested} · {r.full_name}
            </Link>
          ))}
        </details>
      )}
      <div className="uc-bar">
        <input
          type="search"
          aria-label="Find equipment"
          placeholder="Find equipment or serial"
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value);
            setSelected("");
          }}
        />
        <div>
          <button
            aria-label="Previous fleet week"
            onClick={() => move(offset - 1)}
          >
            <ChevronLeft size={18} />
          </button>
          <button onClick={() => move(0)}>Today</button>
          <button aria-label="Next fleet week" onClick={() => move(offset + 1)}>
            <ChevronRight size={18} />
          </button>
        </div>
      </div>
      <div className="op-grid" key={offset}>
        <table>
          <thead>
            <tr>
              <th>Equipment</th>
              {days.map((d) => (
                <th key={d} aria-current={d === today ? "date" : undefined}>
                  {dateLabel(d, { weekday: "short" })}
                  <br />
                  {label(d)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filtered.map((m) => (
              <tr key={m.key}>
                <th scope="row">
                  <div className="op-unit">
                    {equipmentPhotos.has(m.name) && (
                      <img
                        alt=""
                        loading="lazy"
                        src={equipmentPhotos.get(m.name)}
                      />
                    )}
                    <div>
                      {m.name}
                      <small>
                        {m.serial
                          ? "Unit · " + m.serial.slice(-6)
                          : "By equipment type"}
                      </small>
                    </div>
                  </div>
                </th>
                {days.map((day) => {
                  const slots = m.slots.filter(
                    (s) =>
                      s.start <= day && (day <= s.end || s.state === "Late"),
                  );
                  const key = m.key + day;
                  const state =
                    slots.length > 1
                      ? "Overlap"
                      : slots[0]?.state === "Late" && day < today
                        ? "On rent"
                        : slots[0]?.state;
                  return (
                    <td key={day} data-today={day === today}>
                      {!slots.length ? (
                        "—"
                      ) : (
                        <button
                          aria-expanded={selected === key}
                          data-state={state}
                          aria-label={m.name + " " + day + " " + state}
                          onClick={() =>
                            setSelected(selected === key ? "" : key)
                          }
                        >
                          {state}
                          {slots.length > 1 ? " (" + slots.length + ")" : ""}
                        </button>
                      )}
                      {selected === key && (
                        <div className="op-slot">
                          {slots.map((slot, i) => (
                            <Link key={i} to={"/admin?request=" + slot.id}>
                              {slot.name} · {slot.state} × {slot.quantity}
                              <small>
                                {label(slot.start)} – {label(slot.end)}
                              </small>
                            </Link>
                          ))}
                        </div>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!filtered.length && <p>No matching equipment.</p>}
      <p>
        Blank days show no recorded activity. Inquiries and overlaps need
        review. A late unit stays flagged until its return is recorded.
        Equipment without a serial is grouped by type.
      </p>
    </>
  );
}

function Ledger({ rows, now }: { rows: Balance[]; now: number }) {
  const [filter, setFilter] = useState("");
  const [lateOnly, setLateOnly] = useState(false);
  const { entries, review } = openBalances(rows);
  const today = localDay(new Date(now).toISOString());
  const late = (r: Balance) =>
    r.status === "overdue" ||
    Boolean(localDay(r.due_at) && localDay(r.due_at) < today);
  const shown = entries.filter(
    (r) =>
      (!lateOnly || late(r)) &&
      [r.invoice_number, r.customer_name, r.business_name]
        .join(" ")
        .toLowerCase()
        .includes(filter.trim().toLowerCase()),
  );
  const total = (items: Balance[]) =>
    money(
      items.reduce(
        (sum, r) => sum + Math.round(Number(r.balance_due) * 100),
        0,
      ) / 100,
    );
  return (
    <>
      <p>
        Issued USD invoices with money remaining. Due dates use Utah time.
        Record payments only after verifying the receipt.
      </p>
      {review.length > 0 && (
        <p role="alert" className="op-review">
          {review.length} invoices excluded. Check missing rental links,
          currency or amounts before relying on totals.
        </p>
      )}
      <div className="op-totals">
        <button aria-pressed={!lateOnly} onClick={() => setLateOnly(false)}>
          Outstanding · {entries.length}
          <strong>{total(entries)}</strong>
        </button>
        <button aria-pressed={lateOnly} onClick={() => setLateOnly(true)}>
          Past due · {entries.filter(late).length}
          <strong>{total(entries.filter(late))}</strong>
        </button>
      </div>
      <div className="uc-bar">
        <input
          type="search"
          aria-label="Find invoice"
          placeholder="Customer or invoice number"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <span>
          Showing {shown.length} · {total(shown)}
        </span>
      </div>
      {shown.map((r) => (
        <Link className="op-invoice" key={r.id} to={"/invoice/" + r.id}>
          <div>
            {r.business_name || r.customer_name}
            <small>{r.invoice_number}</small>
          </div>
          <div className={late(r) ? "text-orange-300" : ""}>
            {late(r) ? "Past due" : "Due"}
            <small>{formatDocumentDateTime(r.due_at, "No due date")}</small>
          </div>
          <div>
            Paid<small>{money(Number(r.amount_paid))}</small>
          </div>
          <strong>
            {money(Number(r.balance_due))}
            <small>Open invoice ↗</small>
          </strong>
        </Link>
      ))}
      {!shown.length && <p>No open invoices match this view.</p>}
    </>
  );
}
export function OperatorTools({ view, now }: { view: string; now: number }) {
  const fleet = view === "fleet";
  return (
    <section className="op-tools">
      <h1>{fleet ? "Fleet calendar" : "Outstanding balances"}</h1>
      {fleet ? (
        <Records key="fleet" load={readFleet}>
          {(rows) => <CalendarGrid rows={rows} now={now} />}
        </Records>
      ) : (
        <Records key="balances" load={readBalances}>
          {(rows) => <Ledger rows={rows} now={now} />}
        </Records>
      )}
    </section>
  );
}
const stages = [
  ["approval", "Availability"],
  ["quote", "Quote"],
  ["documents", "Documents"],
  ["agreement", "Agreement & invoice"],
  ["approval", "Approval"],
  ["status", "Handoff & return"],
];
export function RentalGuide({
  request,
  check,
}: {
  request: DeskRental;
  check: RentalApprovalChecklist | null;
}) {
  const [target, message] = guideStep(request, check);
  const jump = (key: string) => {
    const node = document.getElementById("rental-" + key);
    node?.focus({ preventScroll: true });
    node?.scrollIntoView({ block: "start" });
  };
  return (
    <section className="op-guide">
      <small>Suggested next step</small>
      <button onClick={() => jump(target)}>
        {message}
        <ArrowUpRight size={18} />
      </button>
      <nav aria-label="Rental steps">
        {stages.map(([key, label], i) => (
          <button key={label} onClick={() => jump(key)}>
            {i + 1}. {label}
          </button>
        ))}
      </nav>
    </section>
  );
}
