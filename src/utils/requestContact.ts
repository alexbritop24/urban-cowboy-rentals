export interface Contact {
  method: "sent_mail" | "spoke";
  created_at: string;
}

export function needsContact(request: { source?: string; status: string | null; contact?: Contact | null }) {
  return request.source === "website" && !request.contact &&
    ["new", "quote_sent", "deposit_pending"].includes(request.status ?? "");
}
