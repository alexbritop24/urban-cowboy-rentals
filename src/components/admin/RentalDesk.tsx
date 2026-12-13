import { Link } from "react-router-dom";
import {
  ArrowDownLeft,
  ArrowUpRight,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Inbox,
  LayoutList,
  LogOut,
  CalendarRange,
  Wallet,
  Plus,
  Truck,
  Users,
  Warehouse,
  type LucideIcon,
} from "lucide-react";
import {
  dateLabel,
  localDay,
  schedule,
  shiftDay,
  type DeskRental,
} from "../../utils/rentalDesk";
import "./rentalDesk.css";

const links = [
  ["rentals", "Rentals", LayoutList],
  ["fleet", "Fleet calendar", CalendarRange],
  ["balances", "Balances", Wallet],
  ["customers", "Customers", Users],
  ["pricing", "Equipment and pricing", Warehouse],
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
  return (
    <aside className="uc-rail">
      <Link to="/admin" className="uc-brand">
        <img
          src="/urban-cowboy-brand.webp"
          alt="Urban Cowboy Rentals"
          width="140"
          height="140"
        />
      </Link>
      <nav aria-label="Staff workspace">
        {links.map(([key, name, Icon]) => (
          <Link
            key={key}
            aria-current={(view || "rentals") === key ? "page" : undefined}
            to={key === "rentals" ? "/admin" : "/admin?view=" + key}
          >
            <Icon size={18} />
            {name}
          </Link>
        ))}
      </nav>
      <button onClick={logout} disabled={busy}>
        <LogOut size={17} />
        {busy ? "Signing out…" : "Sign out"}
      </button>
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
  ["returns", "Due today", ArrowDownLeft],
  ["late", "Overdue", Clock3],
];
export function DeskOverview({
  requests,
  now,
  filter,
  choose,
  offset,
  move,
}: {
  requests: DeskRental[];
  now: number;
  filter: string;
  choose: (key: string) => void;
  offset: number;
  move: (n: number) => void;
}) {
  const today = localDay(new Date(now).toISOString());
  const first = shiftDay(today, offset * 7);
  const rows = requests.map((r) => ({
    ...schedule(r, now),
    new: (r.status || "new") === "new",
  }));
  return (
    <>
      <div className="uc-title">
        <div>
          <p>
            {dateLabel(today, {
              weekday: "long",
              month: "long",
              day: "numeric",
            })}{" "}
            · Utah time
          </p>
          <h1>Rental overview</h1>
        </div>
        <Link to="/admin?request=new">
          <Plus size={19} />
          New rental request
        </Link>
      </div>
      <div className="uc-metrics">
        {metrics.map(([key, label, Icon]) => (
          <button
            key={key}
            data-key={key}
            aria-pressed={filter === key}
            onClick={() => choose(key)}
          >
            <Icon size={19} />
            <span>{label}</span>
            <b>{rows.filter((row) => row[key]).length}</b>
          </button>
        ))}
      </div>
      <section className="uc-week" aria-label="Rental schedule">
        <div className="uc-bar">
          <h2>Rental schedule</h2>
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
        <div className="uc-legend">
          <span>
            <ArrowUpRight size={15} />
            Starts
          </span>
          <span>
            <ArrowDownLeft size={15} />
            Final returns
          </span>
          Scheduled & active rentals
        </div>
        <div className="uc-days" key={first}>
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
                aria-current={day === today ? "date" : undefined}
                aria-pressed={filter === key}
                onClick={() => choose(key)}
                aria-label={
                  day + ", " + starts + " starts, " + ends + " returns"
                }
              >
                <span>{dateLabel(day, { weekday: "short" })}</span>
                <strong>
                  {dateLabel(day, { month: "short", day: "numeric" })}
                </strong>
                <div>
                  <span>
                    <ArrowUpRight size={15} />
                    {starts}
                  </span>
                  <span>
                    <ArrowDownLeft size={15} />
                    {ends}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </section>
    </>
  );
}
