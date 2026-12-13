export interface Contact {
  method: "sent_mail" | "spoke";
  created_at: string;
}

interface Intake {
  source?: string;
  status: string | null;
  contact?: Contact | null;
  return_date?: string | null;
  rental_request_items?: readonly unknown[];
}

export function needsRecordReview(request: Intake, now: number) {
  return ["new", "quote_sent", "deposit_pending"].includes(request.status ?? "") &&
    request.rental_request_items?.length === 0 && !!request.return_date &&
    Date.parse(request.return_date) <= now;
}

export function needsContact(request: Intake, now = Date.now()) {
  return request.source === "website" && !request.contact && !needsRecordReview(request, now) &&
    ["new", "quote_sent", "deposit_pending"].includes(request.status ?? "");
}
