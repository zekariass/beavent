"use client";

import {
  formatDualDate,
  formatEthiopianTime,
  formatStandardTime,
  toEthiopianTime,
} from "@beavent/calendar";
import type { Language } from "@beavent/i18n";
import { calendarLanguage } from "@beavent/venue";
import { useEffect, useId, useRef, useState, type ComponentProps } from "react";
import { translator } from "@/lib/i18n";

type InputProps = Omit<ComponentProps<"input">, "type" | "ref"> & {
  language: Language;
  /** Dense tables: say nothing under an empty field (a chosen value is still read back). */
  quiet?: boolean;
};

/**
 * The text under a native date or time field: the browser draws these fields in its own language and format (an
 * English `dd/mm/yyyy` or `--:--` on an Amharic page), so the field says what it is, and once a value is chosen it is
 * read back in both calendars (DD7), the reader's first.
 */
function useChosen(props: Pick<InputProps, "value" | "defaultValue">) {
  const ref = useRef<HTMLInputElement>(null);
  const [own, setOwn] = useState(String(props.defaultValue ?? ""));
  const initial = String(props.defaultValue ?? "");
  // A form reset puts the field back to its starting value without telling React.
  useEffect(() => {
    const form = ref.current?.form;
    if (!form) return;
    const reset = () => setOwn(initial);
    form.addEventListener("reset", reset);
    return () => form.removeEventListener("reset", reset);
  }, [initial]);
  const value = props.value !== undefined ? String(props.value) : own;
  return { ref, value, setOwn };
}

/** "2027-01-12" read back as "Jan 12, 2027 · Tir 4, 2019" (Ethiopian first for Amharic readers). */
export function chosenDate(value: string, language: Language): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const prefs = {
    language: calendarLanguage(language),
    calendar: language === "en" ? ("GREGORIAN" as const) : ("ETHIOPIAN" as const),
    timeConvention: language === "am" ? ("ETHIOPIAN" as const) : ("STANDARD" as const),
    timeZone: "Africa/Addis_Ababa",
  };
  const text = formatDualDate({ year, month, day }, prefs, { weekday: false, year: true });
  return `${text.primary} · ${text.secondary}`;
}

/** "09:00" read back as "ጠዋት 3:00 · 09:00" (Amharic) or "09:00 · 3:00 in the morning". */
export function chosenTime(value: string, language: Language): string | null {
  const match = /^(\d{2}):(\d{2})/.exec(value);
  if (!match) return null;
  const [hour, minute] = [Number(match[1]), Number(match[2])];
  if (hour > 23 || minute > 59) return null;
  const ethiopian = formatEthiopianTime(toEthiopianTime(hour, minute), calendarLanguage(language));
  const standard = formatStandardTime(hour, minute);
  return language === "am" ? `${ethiopian} · ${standard}` : `${standard} · ${ethiopian}`;
}

const note = "bv-type-caption text-fg-muted";

/** A date field (native picker) that says which calendar it is and reads the chosen day back in both. */
export function DateInput({ language, quiet, onChange, ...props }: InputProps) {
  const t = translator(language);
  const id = useId();
  const { ref, value, setOwn } = useChosen(props);
  const read = chosenDate(value, language) ?? (quiet ? null : t("dateInput.hint"));
  return (
    <>
      <input
        {...props}
        ref={ref}
        type="date"
        aria-describedby={read ? id : undefined}
        onChange={(e) => {
          setOwn(e.target.value);
          onChange?.(e);
        }}
      />
      <span id={id} className={note} aria-live="polite">
        {read}
      </span>
    </>
  );
}

/** A time field (native picker) that says what it is and reads the chosen time back on the Ethiopian clock too. */
export function TimeInput({ language, quiet, onChange, ...props }: InputProps) {
  const t = translator(language);
  const id = useId();
  const { ref, value, setOwn } = useChosen(props);
  const read = chosenTime(value, language) ?? (quiet ? null : t("timeInput.hint"));
  return (
    <>
      <input
        {...props}
        ref={ref}
        type="time"
        aria-describedby={read ? id : undefined}
        onChange={(e) => {
          setOwn(e.target.value);
          onChange?.(e);
        }}
      />
      <span id={id} className={note} aria-live="polite">
        {read}
      </span>
    </>
  );
}
