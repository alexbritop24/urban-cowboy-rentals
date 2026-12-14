import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
export interface PerformanceTotals {
  today: string;
  ytd: number;
  previous: number;
  lifetime: number;
  estimated: number;
  undated: number;
  years: Record<string, number>;
  customers: Record<string, number>;
  reviews: string[];
}
export function useRentalPerformance(
  enabled: boolean,
  revision: number,
  day: string,
) {
  const [result, setResult] = useState<{
    day: string;
    revision: number;
    data: PerformanceTotals | null;
  }>();
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void (async () => {
      let totals: PerformanceTotals | null = null;
      try {
        const { data, error } = await supabase
          .rpc("get_rental_performance")
          .abortSignal(AbortSignal.timeout(10000));
        if (
          !error &&
          typeof data?.today === "string" &&
          Number.isInteger(data.lifetime) &&
          Number.isInteger(data.ytd) &&
          Number.isInteger(data.previous) &&
          data.years &&
          data.customers &&
          Array.isArray(data.reviews)
        )
          totals = data;
      } finally {
        if (active) setResult({ day, revision, data: totals });
      }
    })().catch(() => undefined);
    return () => {
      active = false;
    };
  }, [enabled, day, revision]);
  return enabled && result?.day === day && result.revision === revision
    ? result.data
    : undefined;
}
