/** Today's date in Malaysia as YYYY-MM-DD, whatever the device's time zone. */
export function todayMYT(now: Date = new Date()): string {
  return new Date(now.getTime() + 8 * 3600_000).toISOString().slice(0, 10);
}

/** Whole days from `today` to `date`. Negative = in the past. */
export function daysUntil(date: string, today: string): number {
  return Math.round((Date.parse(date.slice(0, 10)) - Date.parse(today)) / 86_400_000);
}

/** "29 Dec", with the year only when it isn't this year. */
export function shortDate(iso: string): string {
  return new Date(iso.slice(0, 10) + "T12:00:00Z").toLocaleDateString("en-GB", {
    day: "numeric", month: "short", timeZone: "UTC",
    year: iso.slice(0, 4) === todayMYT().slice(0, 4) ? undefined : "numeric",
  });
}
