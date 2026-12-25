import { formatDualDate, type DisplayPreferences } from "@beavent/calendar";

import { staffDualTime } from "./clock.ts";

/** The zone door dates are shown in when the API did not name one (G13: the door device endpoints carry none). */
export const DEFAULT_ZONE = "Africa/Addis_Ababa";

export interface When {
  day: { primary: string; secondary: string };
  time: { primary: string; secondary: string };
  /** One line for a row: "Sat 5 Dec · 19:00". */
  line: string;
  /** The same for a screen reader and the second calendar. */
  secondLine: string;
}

/** An instant in the event's own time zone, with the person's calendar and clock choices (DD7). */
export function whenOf(iso: string, display: DisplayPreferences, zone?: string | null): When {
  const prefs = { ...display, timeZone: zone || DEFAULT_ZONE };
  const day = formatDualDate(iso, prefs, { weekday: true });
  const time = staffDualTime(iso, prefs);
  return {
    day,
    time,
    line: `${day.primary} · ${time.primary}`,
    secondLine: `${day.secondary} · ${time.secondary}`,
  };
}

/** When a message arrived, for the team: "Dec 24 · 14:30" in the reader's first convention, the other beside it (DD7). */
export function stampOf(
  iso: string,
  display: DisplayPreferences,
  zone?: string | null,
): { primary: string; secondary: string } {
  const prefs = { ...display, timeZone: zone || DEFAULT_ZONE };
  const day = formatDualDate(iso, prefs, { year: false });
  const time = staffDualTime(iso, prefs);
  return {
    primary: `${day.primary} · ${time.primary}`,
    secondary: `${day.secondary} · ${time.secondary}`,
  };
}
