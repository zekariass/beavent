"use client";

import type { Schemas } from "@beavent/api-client";
import {
  ETHIOPIAN_MONTHS,
  WEEKDAYS,
  defaultDisplayPreferences,
  formatDualTime,
  gregorianToEthiopian,
  gregorianToJdn,
  isoWeekday,
} from "@beavent/calendar";
import { createTranslator, type Language } from "@beavent/i18n";
import { addDays, calendarLanguage, partOfDay } from "@beavent/venue";

// The time step shared by booking (S-08) and rescheduling (S-12): a strip of days and times grouped by part of day,
// each in both conventions with the reader's first (DD7).

export { addDays, localDateOf, todayIn } from "@beavent/venue";

/** Bookable times of one day, grouped into morning, afternoon and evening. */
export function TimeGrid({
  slots,
  timeZone,
  language,
  chosen,
  onChoose,
}: {
  slots: Schemas["AvailabilitySlot"][];
  timeZone: string;
  language: Language;
  chosen: string | null;
  onChoose: (start: string) => void;
}) {
  const t = createTranslator(language);
  const prefs = defaultDisplayPreferences(calendarLanguage(language), timeZone);
  return (
    <>
      {(["morning", "afternoon", "evening"] as const).map((period) => {
        const inPeriod = slots.filter((s) => partOfDay(s.start, timeZone) === period);
        if (inPeriod.length === 0) return null;
        return (
          <fieldset key={period} className="flex flex-col gap-2">
            <legend className="bv-type-label mb-2 text-fg-muted">
              {t(`booking.time.${period}`)}
            </legend>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {inPeriod.map((s) => {
                const label = formatDualTime(s.start, prefs);
                const selected = chosen === s.start;
                return (
                  <button
                    type="button"
                    key={s.start}
                    aria-pressed={selected}
                    onClick={() => onChoose(s.start)}
                    className={`flex min-h-14 flex-col items-center justify-center rounded-md border px-2 py-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus ${
                      selected
                        ? "border-primary bg-primary text-on-primary"
                        : "border-border-strong bg-surface-raised text-fg hover:border-primary"
                    }`}
                  >
                    <span className="bv-type-label">{label.primary}</span>
                    <span className={`bv-type-caption ${selected ? "" : "text-fg-muted"}`}>
                      {label.secondary}
                    </span>
                  </button>
                );
              })}
            </div>
          </fieldset>
        );
      })}
    </>
  );
}

/** Seven days from `from`: weekday and day number in the reader's calendar, the other calendar beneath. */
export function DayStrip({
  from,
  selected,
  language,
  withTimes,
  onSelect,
  count = 7,
  until,
}: {
  from: string;
  /** One day, or several (the waitlist chooses up to seven). */
  selected: string | ReadonlySet<string>;
  language: Language;
  withTimes: Set<string> | null;
  onSelect: (date: string) => void;
  count?: number;
  /** The last date that can be booked (the answer's `bookableUntil`); later days are shown but cannot be chosen. */
  until?: string;
}) {
  const lang = calendarLanguage(language);
  const ethiopianFirst = defaultDisplayPreferences(lang).calendar === "ETHIOPIAN";
  return (
    <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
      {Array.from({ length: count }, (_, i) => addDays(from, i)).map((date) => {
        const [y, m, d] = date.split("-").map(Number) as [number, number, number];
        const weekday =
          WEEKDAYS[lang][isoWeekday(gregorianToJdn({ year: y, month: m, day: d })) - 1]!;
        const eth = gregorianToEthiopian({ year: y, month: m, day: d });
        const gregorian = new Intl.DateTimeFormat("en", {
          day: "numeric",
          month: "short",
          timeZone: "UTC",
        }).format(Date.UTC(y, m - 1, d));
        const ethiopian = `${ETHIOPIAN_MONTHS[lang][eth.month - 1]} ${eth.day}`;
        const isSelected = typeof selected === "string" ? date === selected : selected.has(date);
        const beyond = until !== undefined && date > until;
        const empty = beyond || (withTimes != null && !withTimes.has(date));
        return (
          <button
            type="button"
            key={date}
            aria-pressed={isSelected}
            disabled={beyond}
            onClick={() => onSelect(date)}
            className={`flex min-h-16 min-w-20 shrink-0 flex-col items-center justify-center rounded-md border px-2 py-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus ${
              isSelected
                ? "border-primary bg-primary text-on-primary"
                : beyond
                  ? "border-border bg-surface-raised"
                  : "border-border bg-surface-raised hover:border-primary"
            }`}
          >
            <span
              className={`bv-type-caption ${isSelected ? "" : empty ? "text-fg-subtle" : "text-fg-muted"}`}
            >
              {weekday.slice(0, lang === "en" ? 3 : undefined)}
            </span>
            <span
              className={`bv-type-label ${isSelected ? "" : empty ? "text-fg-subtle" : "text-fg"}`}
            >
              {ethiopianFirst ? ethiopian : gregorian}
            </span>
            <span className={`bv-type-caption ${isSelected ? "" : "text-fg-subtle"}`}>
              {ethiopianFirst ? gregorian : ethiopian}
            </span>
          </button>
        );
      })}
    </div>
  );
}
