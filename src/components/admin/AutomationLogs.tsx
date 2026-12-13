import { operationalAutomationLogs } from "../../utils/dashboardRecords";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { supabase } from "../../lib/supabase";

import type { AutomationLog } from "../../types/automation";

const AutomationLogs = ({excludedRequestIds = []}: {excludedRequestIds?: readonly string[]}) => {
  const [logs, setLogs] = useState<AutomationLog[]>([]);
  const [loading, setLoading] = useState(true);

  const [failed, setFailed] = useState(false);
  const revision = useRef(0);
  const fetchLogs = useCallback(async () => {
    const request = ++revision.current;
    try {
      const fields = "id,created_at,rental_request_id,event_type,status,channel";
      const [history, activity] = await Promise.all(
        ["automation_logs", "rental_activity"].map(table =>
          supabase.from(table).select(fields).order("created_at", { ascending: false }).limit(100)
        )
      );
      if (request !== revision.current) return;
      setFailed(Boolean(history.error || activity.error));
      const historical = (history.data ?? []).map(row => ({
        ...row, status: "unverified", message: "Historical entry. Check the provider before following up.",
      }));
      const current = (activity.data ?? []).map(row => ({
        ...row, message: "Saved business action. Delivery has not been confirmed.",
      }));
      setLogs([...current, ...historical].sort((a,b) => Date.parse(b.created_at) - Date.parse(a.created_at)));
    } catch {
      if (request === revision.current) setFailed(true);
    } finally {
      if (request === revision.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const initialLoadTimer = window.setTimeout(() => {
      void fetchLogs();
    }, 0);

    const channel = supabase
      .channel("automation-logs-realtime")
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "rental_activity",
        },
        () => {
          fetchLogs();
        }
      )
      .subscribe();

    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void fetchLogs();
    }, 60000);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(initialLoadTimer);
      supabase.removeChannel(channel);
    };
  }, [fetchLogs]);

  const visibleLogs = useMemo(() => operationalAutomationLogs(logs, excludedRequestIds), [logs, excludedRequestIds]);

  if (loading) {
    return (
      <div className="text-[#d6c7b8]">
        Loading automation logs...
      </div>
    );
  }

  return (
    <div className="rounded-3xl border border-yellow-500/10 bg-[#11100d] p-6">
      <div className="mb-6 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <h2 className="text-2xl font-black text-[#fff7ed]">
          Recent activity
        </h2>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={fetchLogs}
            className="rounded-full border border-yellow-500/20 bg-[#1a1612] px-5 py-3 text-sm font-black uppercase tracking-[0.08em] text-[#fff7ed] transition hover:border-yellow-500/50"
          >
            Refresh Logs
          </button>

          <div className="rounded-full border border-yellow-500/20 px-4 py-2 text-sm text-[#f4b000]">
            {visibleLogs.length} Events
          </div>
        </div>
      </div>

      <p className="mb-3 text-sm">Latest 100 records from each source. Refresh after a change. These records do not confirm email or SMS delivery.</p>
      {failed && <p role="alert">Some activity could not be loaded. Refresh before relying on this list.</p>}
      {visibleLogs.length === 0 ? (
        <p className="text-[#b8a99a]">
          No visible activity.
        </p>
      ) : (
        <div className="space-y-4">
          {visibleLogs.map((log) => (
            <div
              key={log.id}
              className="rounded-2xl border border-yellow-500/10 bg-[#050402] p-5"
            >
              <div className="mb-3 flex flex-wrap items-center gap-3">
                <span className="rounded-full bg-[#f4b000]/10 px-3 py-1 text-xs font-bold uppercase tracking-[0.12em] text-[#f4b000]">
                  {log.event_type}
                </span>

                <span className="rounded-full bg-white/5 px-3 py-1 text-xs uppercase tracking-[0.12em] text-[#d6c7b8]">
                  {log.channel}
                </span>

                <span
                  className={`rounded-full px-3 py-1 text-xs font-bold uppercase tracking-[0.12em] ${
                    log.status === "recorded"
                      ? "bg-blue-500/10 text-blue-200"
                      : "bg-yellow-500/10 text-yellow-200"
                  }`}
                >
                  {log.status}
                </span>
              </div>

              <p className="mb-2 text-[#fff7ed]">
                {log.message}
              </p>

              <p className="text-sm text-[#8f8577]">
                {new Date(log.created_at).toLocaleString()}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default AutomationLogs;
