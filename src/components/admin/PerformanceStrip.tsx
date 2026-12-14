import { useState } from "react";
import type { PerformanceTotals } from "../../hooks/useRentalPerformance";

export function PerformanceStrip({
  totals,
  review,
}: {
  totals?: PerformanceTotals | null;
  review: () => void;
}) {
  const [choice, setChoice] = useState("");
  if (!totals)
    return (
      <p className="py-3 text-sm text-stone-300" role="status">
        {totals === null
          ? "Rental totals and document review counts unavailable. Refresh rentals to retry."
          : "Loading rental totals…"}
      </p>
    );
  const year = Number(totals.today.slice(0, 4));
  const selected = Number(choice) || year;
  const current = selected === year;
  const count = current ? totals.ytd : (totals.years[selected] ?? 0);
  const previous = current
    ? totals.previous
    : (totals.years[selected - 1] ?? 0);
  const difference = count - previous;
  const through = new Date(totals.today + "T12:00:00Z").toLocaleDateString(
    "en-US",
    { month: "short", day: "numeric", timeZone: "UTC" },
  );
  const options = [
    ...new Set([year, year - 1, ...Object.keys(totals.years).map(Number)]),
  ].sort((a, b) => b - a);
  return (
    <section
      aria-label="Completed rentals"
      className="my-4 flex flex-wrap items-center gap-x-6 gap-y-3 rounded-xl border border-white/10 bg-white/[.03] px-4 py-3 text-sm text-stone-300"
    >
      <div className="flex flex-wrap items-center gap-3">
        <select
          aria-label="Rental year"
          className="rounded-md border border-white/20 bg-[#202221] px-2 py-2 font-semibold text-white"
          value={selected}
          onChange={(e) => setChoice(e.target.value)}
        >
          {options.map((y) => (
            <option key={y} value={y}>
              {y === year ? y + " YTD" : y}
            </option>
          ))}
        </select>
        <p aria-live="polite">
          <b className="mr-1 text-xl text-white">{count.toLocaleString()}</b>{" "}
          completed
        </p>
      </div>
      <p>
        {difference === 0
          ? "No change"
          : Math.abs(difference).toLocaleString() +
            (difference > 0 ? " more" : " fewer")}{" "}
        vs. {previous.toLocaleString()} in {selected - 1}
        {current ? " through " + through : ""}
      </p>
      <p className="sm:ml-auto">
        <b className="mr-1 text-xl text-white">
          {totals.lifetime.toLocaleString()}
        </b>{" "}
        lifetime rentals
      </p>
      {totals.reviews.length > 0 && (
        <button
          onClick={review}
          className="rounded-md border border-amber-400/40 px-3 py-2 font-bold text-amber-300"
        >
          Review documents ({totals.reviews.length})
        </button>
      )}
      {(totals.estimated > 0 || totals.undated > 0) && (
        <p className="w-full text-xs">
          {totals.estimated > 0 &&
            "Used scheduled return dates for " +
              totals.estimated +
              " older rentals. "}
          {totals.undated > 0 &&
            totals.undated +
              " without a usable date count toward lifetime only."}
        </p>
      )}
    </section>
  );
}
