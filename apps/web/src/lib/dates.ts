/** `YYYY-MM-DD` in the device's local time zone (unlike `toISOString()`, which is UTC). */
export function localIsoDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Local calendar date of an ISO timestamp, or `null` when it cannot be parsed. */
export function localIsoDateOf(iso: string): string | null {
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? null : localIsoDate(parsed);
}
