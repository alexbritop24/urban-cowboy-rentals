const mountainOffset = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Denver",
  timeZoneName: "longOffset",
});

const getOffset = (timestamp: number) => {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return undefined;

  return mountainOffset.formatToParts(date)
    .find((part) => part.type === "timeZoneName")?.value.slice(3);
};

export const mountainBookingDateTimeToIso = (dateTime: string): string | null => {
  if (!dateTime) return null;

  const wallTime = Date.parse(`${dateTime}Z`);
  if (Number.isNaN(wallTime)) return null;

  // Check both sides of a possible clock change. For a repeated time, use
  // its first occurrence. A skipped time has no matching offset.
  const day = 24 * 60 * 60 * 1000;
  const offsets = new Set([getOffset(wallTime - day), getOffset(wallTime + day)]);
  for (const offset of offsets) {
    if (!offset) continue;
    const timestamp = Date.parse(`${dateTime}${offset}`);
    if (getOffset(timestamp) === offset) return new Date(timestamp).toISOString();
  }

  return null;
};

const denverClock = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "America/Denver", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

export const bookingInputTime = (iso: string) => {
  if (!/(Z|[+-]\d{2}:?\d{2})$/i.test(iso)) return iso;
  const local = denverClock.format(new Date(iso)).replace(" ", "T");
  return local.endsWith(":00") ? local.slice(0, 16) : local;
};
