import { Link } from "react-router-dom";
import { Settings, Tags } from "lucide-react";
import { equipmentPhotos } from "./equipmentPhotos";
import { publishedPrice } from "../../domain/pricing/publishedRates";
import { formatDocumentCurrency } from "../../utils/documentPresentation";
import { useState } from "react";
import { loadRentalPrices, useRentalPrices } from "../../hooks/useRentalPrices";
import type { RentalPrices } from "../../hooks/useRentalPrices";
import { supabase } from "../../lib/supabase";

function EquipmentPriceEditor({
  item,
  onPublished,
  visible,
}: {
  visible: boolean;
  item: RentalPrices;
  onPublished: (name: string) => void;
}) {
  const [amounts, setAmounts] = useState(
    item.rates.map((rate) => String(rate.price)),
  );
  const rates = item.rates.map((rate, index) => ({
    ...rate,
    price: Number(amounts[index]),
  }));
  const preview = (days: number) =>
    publishedPrice({
      rates,
      quantity: 1,
      startDate: "2027-01-01T16:00:00Z",
      endDate: new Date(Date.UTC(2027, 0, 1 + days, 16)).toISOString(),
    });
  const dirty = amounts.some(
    (value, i) => Number(value) !== item.rates[i].price,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <form
      hidden={!visible}
      className="rounded-xl border border-[#514337] bg-[#1c1915] p-5"
      onSubmit={async (event) => {
        event.preventDefault();
        if (busy) return;
        setError("");
        if (
          amounts.some(
            (value) =>
              !/^\d+(\.\d{1,2})?$/.test(value) ||
              Number(value) <= 0 ||
              Number(value) > 99999999.99,
          )
        ) {
          setError(
            "Enter a positive price with up to two decimal places for each duration.",
          );
          return;
        }
        setBusy(true);
        try {
          const { error } = await supabase.rpc("save_rental_rates", {
            equipment_key: item.equipment_id,
            expected_rates: item.rates,
            next_rates: rates,
          });
          if (error) throw error;
          onPublished(item.equipment_name);
          await loadRentalPrices();
        } catch (error) {
          setError(
            error instanceof Error
              ? error.message
              : "Could not save. Reload prices and try again.",
          );
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2 className="text-lg font-bold">{item.equipment_name}</h2>
      <div className="my-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
        {item.rates.map((rate, index) => (
          <label key={rate.label} className="text-sm">
            {rate.label} (USD)
            <input
              required
              inputMode="decimal"
              disabled={busy}
              value={amounts[index]}
              onChange={(event) =>
                setAmounts((current) =>
                  current.map((value, position) =>
                    position === index ? event.target.value : value,
                  ),
                )
              }
              className="mt-1 w-full rounded-lg border border-[#786655] bg-[#14120f] px-3 py-2"
            />
          </label>
        ))}
      </div>
      <details className="mb-4 text-sm">
        <summary className="cursor-pointer py-2 font-semibold">
          Preview prices before publishing
        </summary>
        {[1, 2, 4, 5, 7, 8, 14, 21, 28].map((days) => {
          const price = preview(days);
          return (
            <div
              key={days}
              className="flex justify-between gap-3 border-b border-white/10 py-2"
            >
              <span>
                {days} {days === 1 ? "day" : "days"}
              </span>
              <span>
                {price
                  ? price.basis + " · " + formatDocumentCurrency(price.total)
                  : "Check rates"}
              </span>
            </div>
          );
        })}
      </details>
      {rates.some(
        (rate) =>
          rate.label === "4hr" && rate.price > (preview(1)?.total ?? Infinity),
      ) && (
        <p className="mb-4 text-amber-200">
          The day rate costs less than four hours. Customers will get the lower
          rate.
        </p>
      )}
      {dirty && (
        <p className="text-sm">
          Unpublished changes for this equipment. Publish before leaving
          Settings.
        </p>
      )}
      <button
        disabled={busy || !dirty}
        className="rounded-lg bg-[#f4b000] px-4 py-2 font-semibold text-black"
      >
        {busy ? "Saving…" : "Publish prices"}
      </button>
      {error && (
        <p role="alert" className="mt-3 text-red-200">
          {error}
        </p>
      )}
    </form>
  );
}
export default function EquipmentPricing({ editing }: { editing: boolean }) {
  const [published, setPublished] = useState("");
  const [selected, setSelected] = useState("");
  const [search, setSearch] = useState("");
  const { rows, loading, error } = useRentalPrices();
  const active = rows.find((r) => r.equipment_id === selected) ?? rows[0];
  const filtered = rows.filter((r) =>
    r.equipment_name.toLowerCase().includes(search.trim().toLowerCase()),
  );
  return (
    <section className="dc-work dc-equipment">
      <div className="dc-title">
        <h1>{editing ? "Settings" : "Equipment"}</h1>
        {!editing && (
          <Link to="/admin?view=settings">
            <Settings size={17} />
            Edit prices
          </Link>
        )}
      </div>
      {editing ? (
        <>
          <h2>
            <Tags size={19} /> Price editor
          </h2>
          <p>
            Choose equipment to edit its rates. The lowest combination that
            covers the rental applies automatically. Check printed lease rates
            before publishing. Existing agreements and invoices keep their saved
            prices.
          </p>
        </>
      ) : (
        <p>
          Published rental rates in USD. Check the fleet calendar for bookings.
        </p>
      )}
      <div className="dc-rate-controls">
        {editing && active ? (
          <label>
            Equipment
            <select
              value={active.equipment_id}
              onChange={(event) => {
                setSelected(event.target.value);
                setPublished("");
              }}
            >
              {rows.map((item) => (
                <option key={item.equipment_id} value={item.equipment_id}>
                  {item.equipment_name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          !editing && (
            <input
              type="search"
              placeholder="Find equipment"
              aria-label="Find equipment"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          )
        )}
        <button onClick={() => void loadRentalPrices()}>Reload prices</button>
      </div>
      {published && <p role="status">Prices published for {published}.</p>}
      {loading && <p role="status">Loading prices…</p>}
      {error && <p role="alert">{error}</p>}
      {!loading &&
        !error &&
        (!rows.length || (!editing && !filtered.length)) && (
          <p>No matching equipment.</p>
        )}
      {editing && active
        ? rows.map((item) => (
            <EquipmentPriceEditor
              key={item.equipment_id + JSON.stringify(item.rates)}
              visible={item.equipment_id === active.equipment_id}
              item={item}
              onPublished={setPublished}
            />
          ))
        : !editing && (
            <ul className="dc-catalog">
              {filtered.map((item) => (
                <li key={item.equipment_id}>
                  <h2>
                    {equipmentPhotos.has(item.equipment_name) && (
                      <img
                        alt=""
                        src={equipmentPhotos.get(item.equipment_name)}
                      />
                    )}
                    {item.equipment_name}
                  </h2>
                  <dl>
                    {item.rates.map((rate) => (
                      <div key={rate.label}>
                        <dt>{rate.label}</dt>
                        <dd>{formatDocumentCurrency(rate.price)}</dd>
                      </div>
                    ))}
                  </dl>
                </li>
              ))}
            </ul>
          )}
    </section>
  );
}
