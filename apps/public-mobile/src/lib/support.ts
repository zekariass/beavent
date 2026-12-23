import {
  WEEKDAYS,
  formatClock,
  formatEthiopianTime,
  gregorianToJdn,
  isoWeekday,
  toEthiopianTime,
  zoned,
  type CalendarLanguage,
} from "@beavent/calendar";

/** The public support settings of a market (`GET /v1/public/support`), the parts the Help screen reads. */
export interface SupportInfo {
  phone?: string | undefined;
  email?: string | undefined;
  /** Local `HH:mm-HH:mm` in `timezone`. */
  hours: string;
  /** `MON-SAT`, or one day such as `SUN`. */
  days: string;
  timezone: string;
  outOfHoursMessage?: Record<string, string> | undefined;
}

export interface HoursWindow {
  /** ISO weekdays, Monday = 1, first and last day of the range (a range may wrap past Sunday). */
  fromDay: number;
  toDay: number;
  open: { hour: number; minute: number };
  close: { hour: number; minute: number };
}

const DAY_CODES = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"] as const;

/** Reads `08:30-18:00` and `MON-SAT`; null when either is not in that shape (the screen then shows no hours). */
export function parseWindow(hours: string, days: string): HoursWindow | null {
  const time = /^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/.exec(hours.trim());
  const range = /^([A-Z]{3})(?:-([A-Z]{3}))?$/.exec(days.trim().toUpperCase());
  if (!time || !range) return null;
  const from = DAY_CODES.indexOf(range[1] as (typeof DAY_CODES)[number]);
  const to = range[2] ? DAY_CODES.indexOf(range[2] as (typeof DAY_CODES)[number]) : from;
  const [, oh, om, ch, cm] = time.map(Number);
  if (from < 0 || to < 0 || oh! > 23 || ch! > 24 || om! > 59 || cm! > 59) return null;
  return {
    fromDay: from + 1,
    toDay: to + 1,
    open: { hour: oh!, minute: om! },
    close: { hour: ch!, minute: cm! },
  };
}

const dayInRange = (day: number, { fromDay, toDay }: HoursWindow): boolean =>
  fromDay <= toDay ? day >= fromDay && day <= toDay : day >= fromDay || day <= toDay;

/** Whether support answers at `now`, in the zone of its hours. */
export function isOpenNow(window: HoursWindow, timeZone: string, now: Date): boolean {
  const local = zoned(now, timeZone);
  const day = isoWeekday(gregorianToJdn(local));
  const minutes = local.hour * 60 + local.minute;
  return (
    dayInRange(day, window) &&
    minutes >= window.open.hour * 60 + window.open.minute &&
    minutes < window.close.hour * 60 + window.close.minute
  );
}

export function dayRangeText(window: HoursWindow, language: CalendarLanguage): string {
  const names = WEEKDAYS[language].map((name) => (language === "en" ? name.slice(0, 3) : name));
  const from = names[window.fromDay - 1]!;
  const to = names[window.toDay - 1]!;
  return window.fromDay === window.toDay ? from : `${from}–${to}`;
}

const standard = ({ hour, minute }: { hour: number; minute: number }) =>
  formatClock(hour % 24, minute);
const ethiopian = (
  { hour, minute }: { hour: number; minute: number },
  language: CalendarLanguage,
) => formatEthiopianTime(toEthiopianTime(hour % 24, minute), language);

/**
 * The hours in both conventions (DD7), the person's preferred first: `Mon–Sat, 8:30 AM – 6:00 PM` and
 * `ጠዋት 2:30 – ከሰዓት 12:00`. The international clock is 12-hour for people (Q7).
 */
export function hoursLines(
  window: HoursWindow,
  language: CalendarLanguage,
  convention: "ETHIOPIAN" | "STANDARD",
): { primary: string; secondary: string } {
  const days = dayRangeText(window, language);
  const intl = `${standard(window.open)} – ${standard(window.close)}`;
  const eth = `${ethiopian(window.open, language)} – ${ethiopian(window.close, language)}`;
  return convention === "ETHIOPIAN"
    ? { primary: `${days}, ${eth}`, secondary: intl }
    : { primary: `${days}, ${intl}`, secondary: eth };
}

/** The out-of-hours sentence in the person's language, else English, else any language the market wrote. */
export function outOfHoursText(info: SupportInfo, language: string): string | null {
  const messages = info.outOfHoursMessage ?? {};
  return messages[language] ?? messages.en ?? Object.values(messages)[0] ?? null;
}
