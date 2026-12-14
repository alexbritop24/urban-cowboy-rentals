import { publicSupabase } from "../lib/supabase";

type Slot = { equipmentName: string; startDate: string; endDate: string };

// Public feedback only. The agreement and approval transactions recheck under lock.
export async function availabilityProblem(items: readonly Slot[]) {
  const retry = "We could not check availability. Your details are still here. Please retry or call us.";
  try {
    const results = await Promise.all(items.map(async item => {
      const { data, error } = await publicSupabase.rpc("has_rental_request_conflict", {
        requested_equipment_name: item.equipmentName,
        requested_pickup: item.startDate,
        requested_return: item.endDate,
      });
      return error || typeof data !== "boolean" ? null : data;
    }));
    if (results.includes(null)) return retry;
    const conflict = results.indexOf(true);
    if (conflict >= 0)
      return items[conflict].equipmentName + " is unavailable for those dates. Choose different dates or call us.";
    return "";
  } catch {
    return retry;
  }
}
