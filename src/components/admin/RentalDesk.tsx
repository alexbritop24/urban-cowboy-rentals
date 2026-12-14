import {PerformanceStrip} from "./PerformanceStrip";
import type {PerformanceTotals} from "../../hooks/useRentalPerformance";
import { useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowUpRight,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Inbox,
  LayoutDashboard,
  LogOut,
  CalendarRange,
  Wallet,
  Plus,
  Truck,
  Users,
  Warehouse,
  FileSignature,
  ReceiptText,
  Settings,
  ChartColumn,
  ClipboardList,
  MapPin,
  Menu,
  X,
  CornerDownLeft,
  type LucideIcon,
} from "lucide-react";
import {
  dateLabel,
  localDay,
  schedule,
  shiftDay,
  dailyAgenda,
  type DeskRental,
} from "../../utils/rentalDesk";
import "./rentalDesk.css";

const links = [
  ["dashboard", "Dashboard", LayoutDashboard],
  ["rentals", "Rentals", ClipboardList],
  ["fleet", "Fleet calendar", CalendarRange],
  ["customers", "Customers", Users],
  ["equipment", "Equipment", Warehouse],
  ["agreements", "Rental agreements", FileSignature],
  ["invoices", "Invoices", ReceiptText],
  ["balances", "Payments & balances", Wallet],
  ["reports", "Reports", ChartColumn],
  ["settings", "Settings", Settings],
] as const;

export function DeskNavigation({
  view,
  logout,
  busy,
}: {
  view: string | null;
  logout: () => void;
  busy: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <aside
      className="uc-rail"
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          setOpen(false);
          document.getElementById("desk-toggle")?.focus();
        }
      }}
    >
      <Link to="/admin" className="uc-brand" onClick={() => setOpen(false)}>
        <img
          src="/urban-cowboy-brand.webp"
          alt="Urban Cowboy Rentals"
          width="112"
          height="112"
        />
        <span aria-hidden="true">
          Urban Cowboy<small>Rentals</small>
        </span>
      </Link>
      <button
        id="desk-toggle"
        aria-expanded={open}
        aria-controls="desk-links"
        onClick={() => setOpen(!open)}
      >
        {open ? <X size={20} /> : <Menu size={20} />}Menu
      </button>
      <div id="desk-links" data-open={open}>
        <nav aria-label="Staff workspace">
          <p>Workspace</p>
          {links.map(([key, name, Icon]) => (
            <Link
              key={key}
              onClick={() => setOpen(false)}
              aria-current={(view || "dashboard") === key ? "page" : undefined}
              to={key === "dashboard" ? "/admin" : "/admin?view=" + key}
            >
              <Icon size={19} strokeWidth={1.8} />
              {name}
            </Link>
          ))}
        </nav>
        <div className="uc-location">
          <svg
            viewBox="0 0 240 107"
            aria-hidden="true"
            fill="none"
            stroke="currentColor"
          >
            <circle cx="159" cy="41" r="26" fill="currentColor" opacity=".16" />
            <path
              d="M0 59 31 46 41 50 83 19 96 29 104 26 130 49 153 38 166 48 199 29 215 41 240 26M0 71 33 59 45 64 83 31 104 47 117 44 138 59 162 56 202 41 219 53 241 43M0 77 27 72 60 64 82 51 93 58 132 72 152 62 167 63 199 51 220 67 240 56M0 92 40 78 81 68 121 79 173 72 211 75 240 66M0 99 78 83 126 89 190 81 240 78M0 53 20 42 30 46 58 30 72 28 83 19 92 23 111 18 137 40 151 35 175 45 215 18 240 20"
              opacity=".75"
            />
          </svg>
          <span>
            <MapPin size={14} /> Salt Lake City, UT
          </span>
        </div>
        <button onClick={logout} disabled={busy}>
          <LogOut size={17} />
          {busy ? "Signing out…" : "Sign out"}
        </button>
      </div>
    </aside>
  );
}

const metrics: [
  "new" | "starts" | "out" | "returns" | "late",
  string,
  LucideIcon,
][] = [
  ["new", "New requests", Inbox],
  ["starts", "Starting today", Truck],
  ["out", "On rent", CalendarDays],
  ["returns", "Due today", CornerDownLeft],
  ["late", "Overdue", Clock3],
];

export function DeskOverview({
  totals, review,
  requests,
  now,
  filter,
  choose,
  offset,
  move,
}: {
  totals?:PerformanceTotals|null;
  review:()=>void;
  requests: DeskRental[];
  now: number;
  filter: string;
  choose: (key: string) => void;
  offset: number;
  move: (n: number) => void;
}) {
  const today = localDay(new Date(now).toISOString());
  const first = shiftDay(today, offset * 7);
  const last = shiftDay(first, 6);
  const selected = filter.startsWith("day:") ? filter.slice(4) : first;
  const agenda = dailyAgenda(requests, selected, now);
  const rows = requests.map((r) => ({
    ...schedule(r, now),
    new: (r.status || "new") === "new",
  }));
  const short = (day: string) =>
    dateLabel(day, { month: "short", day: "numeric" });
  return (
    <>
      <div className="uc-title">
        <div>
          <h1>Rental overview</h1>
          <p>
            <CalendarDays size={15} />
            {dateLabel(today, {
              weekday: "long",
              month: "long",
              day: "numeric",
              year: "numeric",
            })}
            <span>Utah time</span>
          </p>
        </div>
        <Link to="/admin?request=new" aria-label="New rental request">
          <Plus size={19} strokeWidth={2.5} />
          New rental
        </Link>
      </div>
      <PerformanceStrip totals={totals} review={review}/>
      <div className="uc-metrics">
        {metrics.map(([key, label, Icon]) => {
          const count = rows.filter((row) => row[key]).length;
          return (
            <button
              key={key}
              data-key={key}
              data-active={count > 0}
              aria-pressed={filter === key}
              onClick={() => choose(key)}
            >
              <span className="uc-icon">
                <Icon size={20} />
              </span>
              <span>{label}</span>
              <b>{count}</b>
              <ChevronRight className="uc-go" size={16} />
            </button>
          );
        })}
      </div>
      <div className="uc-planner">
        <section className="uc-week" aria-label="Rental schedule">
          <div className="uc-bar">
            <h2>
              {short(first)}
              {first.slice(0, 4) !== last.slice(0, 4) &&
                " " + first.slice(0, 4)}{" "}
              – {short(last)}
              <span>{last.slice(0, 4)}</span>
            </h2>
            <div>
              <button
                aria-label="Previous seven days"
                onClick={() => move(offset - 1)}
              >
                <ChevronLeft size={17} />
              </button>
              <button onClick={() => move(0)}>Today</button>
              <button
                aria-label="Next seven days"
                onClick={() => move(offset + 1)}
              >
                <ChevronRight size={17} />
              </button>
            </div>
          </div>
          <div className="uc-days">
            {Array.from({ length: 7 }, (_, i) => {
              const day = shiftDay(first, i),
                key = "day:" + day;
              const starts = rows.filter(
                (r) => r.booked && r.start === day,
              ).length;
              const ends = rows.filter(
                (r) => (r.booked || r.out) && r.end === day,
              ).length;
              return (
                <button
                  key={day}
                  data-selected={day === selected}
                  aria-current={day === today ? "date" : undefined}
                  aria-pressed={filter === key}
                  onClick={() => choose(key)}
                  aria-label={
                    day + ", " + starts + " starts, " + ends + " returns"
                  }
                >
                  <span>{dateLabel(day, { weekday: "short" })}</span>
                  <strong>{Number(day.slice(-2))}</strong>
                  <span className="uc-counts">
                    <span data-empty={!starts}>{starts || "–"}</span>
                    <span data-empty={!ends}>{ends || "–"}</span>
                  </span>
                </button>
              );
            })}
          </div>
          <div className="uc-legend">
            <span>Starts</span>
            <span>Final returns</span>
            <Link to="/admin?view=fleet">
              Fleet calendar <ArrowUpRight size={15} />
            </Link>
          </div>
        </section>
        <section className="uc-agenda" aria-label="Daily schedule">
          <h2>
            {selected === today
              ? "Today’s schedule"
              : short(selected) + " schedule"}
            <span>{agenda.length}</span>
          </h2>
          <div className="uc-events" key={selected}>
            {agenda.length === 0 && (
              <p>No scheduled starts or returns for {short(selected)}.</p>
            )}
            {agenda.map(({ request, kind, label, time }) => (
              <Link
                to={"/admin?request=" + encodeURIComponent(request.id)}
                key={kind + request.id}
                data-kind={kind}
              >
                <time>{time}</time>
                <div>
                  <strong>{request.business_name || request.full_name}</strong>
                  <small>
                    {label} · {request.equipment_requested}
                  </small>
                </div>
                <ChevronRight size={16} />
              </Link>
            ))}
          </div>
        </section>
      </div>
    </>
  );
}
