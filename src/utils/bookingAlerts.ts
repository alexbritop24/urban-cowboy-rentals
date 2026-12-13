export interface BookingAlert {
  state: "queued" | "sending" | "accepted" | "unknown" | "rejected" | "suppressed";
  updated_at: string;
  http_status: number | null;
  attempts: number;
  event_id: string;
}

export function bookingAlertLabel(alert: BookingAlert | null | undefined, now: number) {
  if (!alert) return "No alert history";
  const status = alert.http_status ? " (HTTP " + alert.http_status + ")" : "";
  switch (alert.state) {
    case "accepted": return "Webhook accepted · delivery unverified";
    case "suppressed": return "Alert skipped";
    case "rejected": return "Alert rejected" + status;
    case "queued":
    case "sending":
      return now - Date.parse(alert.updated_at) >= 300000 ? "Alert overdue" :
        alert.state === "queued" ? "Alert queued" : "Alert in progress";
    default: return "Check alert outcome" + status;
  }
}
