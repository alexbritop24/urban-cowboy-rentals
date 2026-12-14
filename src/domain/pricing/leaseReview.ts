import { publishedLineTotal } from "./publishedRates.ts";
import type { AgreementItem } from "../models/agreementItem";

const octoberSource = "06344564c4b9e69807e970eb4b7fae8dd2e8c77f059220687602718719f3e2ac";
type Line = Pick<AgreementItem, "equipmentId" | "serialNumber" | "quantity" | "dailyRate" | "lineTotal" | "billableDays" | "startDate" | "endDate">;
type Clause = { category: string; body: string };

function hasOctoberExhibit(clauses: Clause[]) {
  return clauses.some(clause => {
    if (clause.category !== "ucr_document_v1") return false;
    try { return JSON.parse(clause.body)?.sourceSha256 === octoberSource; }
    catch { return false; }
  });
}

export function hasT550Mismatch(items: Line[], clauses: Clause[]) {
  if (!hasOctoberExhibit(clauses)) return false;
  return items.some(item => {
    if (item.equipmentId !== "bobcat-t550-skid-steer") return false;
    if (clauses.length !== 1 || !item.serialNumber) return true;
    const doc = JSON.parse(clauses[0].body);
    const row = doc.blocks?.[222]?.rows?.[2];
    return doc.equipmentExhibit !== "t550-20261214" || doc.blocks?.[221]?.title !== "EXHIBIT A"
      || row?.[0] !== "Bobcat T550" || row?.[1] !== item.serialNumber;
  });
}

export function needsLeaseReview(items: Line[], clauses: Clause[]) {
  if (!hasOctoberExhibit(clauses)) return false;
  if (hasT550Mismatch(items, clauses)) return true;
  const revised = clauses.length === 1 && JSON.parse(clauses[0].body)?.rateExhibit === "bobcat-20261213";
  return items.some(item => {
    switch (item.equipmentId) {
      case "lamar-telescopic-dump-9-ton":
      case "hercules-sds-max-demolition-hammer":
        return true;
      case "bobcat-t550-skid-steer":
      case "bobcat-e35r2-compact-excavator":
        return item.dailyRate !== 280 || item.lineTotal !== (revised ? publishedLineTotal({
          ...item, rates: [
            { label: "1 Day", price: 280 }, { label: "1 Week", price: 1200 },
            { label: "2 Weeks", price: 2000 }, { label: "4 Weeks", price: 2800 },
          ],
        }) : 280 * item.quantity * item.billableDays);
      default: return false;
    }
  });
}

// Only unambiguous matches in the October exhibit. An unknown item needs
// a human decision for the whole order, never a partial deposit suggestion.
const deposits = new Map<string, number>([
  ["bobcat-t550-skid-steer", 1000], ["bobcat-e35r2-compact-excavator", 1000],
  ["lamar-telescopic-dump-9-ton", 250], ["rawmaxx-dtx-24-tilt-deck", 250],
  ["wacker-rd12-roller", 500], ["plate-compactor", 200], ["kobalt-hand-tamper", 50],
]);

export function suggestedDeposit(items: Pick<Line,"equipmentId" | "quantity">[], clauses: Clause[]) {
  if (!items.length || !hasOctoberExhibit(clauses)) return null;
  let total = 0;
  for (const { equipmentId, quantity } of items) {
    const amount = deposits.get(equipmentId ?? "");
    if (!amount || !Number.isInteger(quantity) || quantity < 1) return null;
    total += amount * quantity;
  }
  return total;
}
