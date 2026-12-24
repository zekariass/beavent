/** The business console's days and clocks are Ethiopia's (Africa/Addis_Ababa, UTC+3, no daylight saving). */
export const ZONE = "Africa/Addis_Ababa";

/** An instant for a local date ("2026-12-24") and a 24-hour time ("09:30") in Addis Ababa. */
export function addisInstant(date: string, time: string): string {
  return new Date(`${date}T${time}:00+03:00`).toISOString();
}

/** The calendar date `days` after (or before) an ISO date. */
export function addDays(date: string, days: number): string {
  return new Date(new Date(`${date}T00:00:00Z`).getTime() + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

export const isIsoDate = (value: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(value);
export const isClock = (value: string): boolean => /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
