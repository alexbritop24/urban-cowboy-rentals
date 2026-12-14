const utah = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Denver" });

export function calendarDateKey(value: string): string | null {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? utah.format(parsed) : null;
}

/**
 * Release 1 availability uses inclusive calendar-date ranges. Browser callers
 * use this only for immediate feedback; PostgreSQL remains authoritative.
 */
export const rentalDateRangesOverlapInclusive = (
  newStart: string,
  newEnd: string,
  existingStart: string,
  existingEnd: string
): boolean => {
  const newStartDate = calendarDateKey(newStart);
  const newEndDate = calendarDateKey(newEnd);
  const existingStartDate = calendarDateKey(existingStart);
  const existingEndDate = calendarDateKey(existingEnd);

  if (
    !newStartDate ||
    !newEndDate ||
    !existingStartDate ||
    !existingEndDate
  ) {
    return false;
  }

  return newStartDate <= existingEndDate && existingStartDate <= newEndDate;
};
