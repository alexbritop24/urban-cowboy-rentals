// The database repeats these restrictions for stale clients and non-UI callers.
export const nextRentalStates = (current: string, approval: string, quoted: boolean) => {
  const next = new Set([current]);
  const beforeRelease = ["new", "quote_sent", "deposit_pending"];
  if (beforeRelease.includes(current)) {
    if (quoted) {
      next.add("quote_sent");
      next.add("deposit_pending");
    }
    if (approval === "approved") next.add("confirmed");
  }
  if (approval === "approved") {
    const steps: Record<string, string[]> = {
      confirmed: ["preparing_equipment", "scheduled_delivery", "pickup_scheduled", "active_rental"],
      preparing_equipment: ["scheduled_delivery", "pickup_scheduled", "active_rental"],
      scheduled_delivery: ["active_rental"],
      pickup_scheduled: ["active_rental"],
      active_rental: ["return_due", "returned"],
      return_due: ["returned"],
      returned: ["inspection", "completed"],
      inspection: ["completed"],
    };
    for (const state of steps[current] ?? []) next.add(state);
  } else if (!["completed", "cancelled", "active_rental", "return_due", "returned", "inspection"].includes(current)) {
    next.add("cancelled");
  }
  return [...next];
};
