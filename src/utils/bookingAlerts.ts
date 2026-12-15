export interface BookingAlert {
  recipients?: { staff: BookingAlert["state"]; customer: BookingAlert["state"] } | null;
  state: "queued" | "sending" | "accepted" | "unknown" | "rejected" | "suppressed";
  updated_at: string;
  http_status: number | null;
  attempts: number;
  event_id: string;
}

export function bookingAlertLabel(alert: BookingAlert | null | undefined, now: number) {
  if (!alert) return "No alert history";
  if (alert.recipients) {
    const label = (state: BookingAlert["state"]) => {
      switch (state) {
        case "accepted": return "accepted by Gmail";
        case "queued": case "sending":
          if (now - Date.parse(alert.updated_at) >= 300000) return "overdue";
          return state === "queued" ? "waiting" : "sending";
        case "suppressed": return "skipped";
        case "rejected": return "rejected";
        default: return "check Sent mail";
      }
    };
    return "Customer email — " + label(alert.recipients.customer) + " · Staff email — " + label(alert.recipients.staff)
      + (Object.values(alert.recipients).includes("accepted") ? " · Inbox delivery unverified" : "");
  }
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
