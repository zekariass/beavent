"use client";

import type { Schemas } from "@beavent/api-client";
import {
  defaultDisplayPreferences,
  formatDualDate,
  formatEthiopianTime,
  formatStandardTime,
  toEthiopianTime,
  zoned,
} from "@beavent/calendar";
import { createTranslator, type Language } from "@beavent/i18n";
import {
  addDays,
  calendarLanguage,
  dualInline,
  localDateOf,
  partOfDay,
  pick,
  todayIn,
  waitlistWhen,
} from "@beavent/venue";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { DayStrip } from "@/components/booking/time";
import {
  Notice,
  buttonClass,
  listClass,
  secondaryButtonClass,
  secondaryButtonLargeClass,
  textButtonClass,
} from "@/components/business/ui";
import { offerWaitlistTime, waitlistTimes } from "./actions";

type Entry = Schemas["WaitlistEntry"];
type DeskTime = Schemas["WaitlistDeskTime"];

/** A time for the team: the 24-hour clock and Ethiopian time, the reader's own convention first (doc 06 §2.1). */
function clock(instant: string, zone: string, language: Language, short = false) {
  const prefs = defaultDisplayPreferences(calendarLanguage(language), zone);
  const at = zoned(instant, zone);
  const standard = formatStandardTime(at.hour, at.minute);
  const ethiopian = formatEthiopianTime(toEthiopianTime(at.hour, at.minute), prefs.language, {
    short,
  });
  return prefs.timeConvention === "ETHIOPIAN"
    ? { primary: ethiopian, secondary: standard }
    : { primary: standard, secondary: ethiopian };
}

const dayOf = (instant: string, zone: string, language: Language) =>
  formatDualDate(instant, defaultDisplayPreferences(calendarLanguage(language), zone), {
    weekday: true,
  });

/** "Mon, Dec 28 · 14:00 (ቀን 8:00)": the day in the reader's calendar and the time in both conventions. */
function moment(instant: string, zone: string, language: Language) {
  const c = clock(instant, zone, language);
  const d = dayOf(instant, zone, language);
  return `${d.primary} · ${c.primary} (${d.secondary} · ${c.secondary})`;
}

/**
 * Who is waiting at a place, oldest first, with the open offer of each. The team (appointments.manage, or their own
 * time with appointments.manage_own) can offer a waiting person a time by hand; one form is open at a time, so the page
 * has one main button.
 */
export function WaitlistEntries({
  language,
  orgId,
  entries,
  canOffer,
}: {
  language: Language;
  orgId: string;
  entries: Entry[];
  canOffer: boolean;
}) {
  const t = createTranslator(language);
  const router = useRouter();
  const [open, setOpen] = useState<string | null>(null);
  const [done, setDone] = useState<{ id: string; until: string } | null>(null);
  return (
    <ul className={listClass}>
      {entries.map((w) => {
        const offer = w.offer;
        const service = pick(w.serviceName, language);
        return (
          <li key={w.id} className="flex flex-col gap-3 px-3 py-3">
            <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
              <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1">
                <span className="bv-type-body text-fg">
                  {[w.customerName, service].filter(Boolean).join(" · ")}
                </span>
                <span className="bv-type-caption text-fg-muted">
                  {[waitlistWhen(w.days, w.parts, language, t), w.staffName]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                {offer ? (
                  <span className="bv-type-caption text-fg">
                    {t("waitlist-by-hand.offeredUntil", {
                      time: moment(offer.start, w.timezone, language),
                      until: (() => {
                        const c = clock(offer.expiresAt, w.timezone, language);
                        return `${c.primary} (${c.secondary})`;
                      })(),
                    })}
                  </span>
                ) : null}
                {done?.id === w.id ? (
                  <p role="status" className="bv-type-caption text-success">
                    {t("waitlist-by-hand.done", {
                      until: (() => {
                        const c = clock(done.until, w.timezone, language);
                        return `${c.primary} (${c.secondary})`;
                      })(),
                    })}
                  </p>
                ) : null}
              </div>
              {canOffer && w.status === "WAITING" && open !== w.id ? (
                <button
                  type="button"
                  className={secondaryButtonClass}
                  onClick={() => {
                    setDone(null);
                    setOpen(w.id);
                  }}
                >
                  {t("waitlist-by-hand.offer")}
                </button>
              ) : null}
            </div>
            {open === w.id ? (
              <OfferForm
                language={language}
                orgId={orgId}
                entry={w}
                onClose={() => setOpen(null)}
                onOffered={(until) => {
                  setOpen(null);
                  setDone({ id: w.id, until });
                  router.refresh();
                }}
              />
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

type Loaded =
  { kind: "ready"; times: Schemas["WaitlistDeskTimes"] } | { kind: "error"; message: string };

/** The free times of seven days for the entry's service, a day strip, the times of the chosen day, and the offer. */
function OfferForm({
  language,
  orgId,
  entry,
  onClose,
  onOffered,
}: {
  language: Language;
  orgId: string;
  entry: Entry;
  onClose: () => void;
  onOffered: (until: string) => void;
}) {
  const t = createTranslator(language);
  const zone = entry.timezone;
  const today = todayIn(zone);
  const [from, setFrom] = useState(today);
  const [attempt, setAttempt] = useState(0);
  // The answer belongs to the week and the attempt it was asked for; anything else is still loading.
  const key = `${from}:${attempt}`;
  const [loaded, setLoaded] = useState<{ key: string; result: Loaded } | null>(null);
  const result = loaded?.key === key ? loaded.result : null;
  const [day, setDay] = useState<string | null>(null);
  const [chosen, setChosen] = useState<DeskTime | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, run] = useTransition();
  const loadError = t("waitlist-by-hand.loadError");

  useEffect(() => {
    let cancelled = false;
    waitlistTimes(language, orgId, entry.id, from).then(
      (r) =>
        !cancelled &&
        setLoaded({
          key,
          result: r.ok ? { kind: "ready", times: r.times } : { kind: "error", message: r.message },
        }),
      () => !cancelled && setLoaded({ key, result: { kind: "error", message: loadError } }),
    );
    return () => {
      cancelled = true;
    };
  }, [language, orgId, entry.id, from, key, loadError]);

  const items = result?.kind === "ready" ? result.times.items : [];
  const withTimes = new Set(items.map((i) => localDateOf(i.start, zone)));
  // The chosen day, else the first day of the week that has times, else the first day.
  const shown =
    day && day >= from && day <= addDays(from, 6)
      ? day
      : items[0]
        ? localDateOf(items[0].start, zone)
        : from;
  const ofDay = items.filter((i) => localDateOf(i.start, zone) === shown);

  const week = (next: string) => {
    setFrom(next);
    setDay(null);
    setChosen(null);
  };

  const offer = () => {
    if (!chosen) return;
    setError(null);
    run(async () => {
      const r = await offerWaitlistTime(language, orgId, entry.id, chosen.start, chosen.staffId);
      if (r.ok) {
        onOffered(r.entry.offer?.expiresAt ?? chosen.start);
        return;
      }
      setError(r.message);
      // The time may have just gone: ask again so the list shows what is free now.
      setChosen(null);
      setAttempt((n) => n + 1);
    });
  };

  return (
    <section
      aria-label={t("waitlist-by-hand.title")}
      className="flex flex-col gap-4 border-t border-border pt-4"
    >
      <div className="flex flex-col gap-1">
        <h2 className="bv-type-title2 text-fg">{t("waitlist-by-hand.title")}</h2>
        <p className="bv-type-body text-fg-muted">{t("waitlist-by-hand.intro")}</p>
      </div>
      <DayStrip
        from={from}
        selected={shown}
        language={language}
        withTimes={result?.kind === "ready" ? withTimes : null}
        onSelect={(d) => {
          setDay(d);
          setChosen(null);
        }}
      />
      <div className="flex flex-wrap gap-x-6">
        <button
          type="button"
          className={`${textButtonClass} disabled:text-fg-subtle disabled:no-underline`}
          disabled={from <= today}
          onClick={() => week(addDays(from, -7) < today ? today : addDays(from, -7))}
        >
          {t("waitlist-by-hand.earlier")}
        </button>
        <button type="button" className={textButtonClass} onClick={() => week(addDays(from, 7))}>
          {t("waitlist-by-hand.later")}
        </button>
      </div>

      {result === null ? (
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6" aria-busy>
          <span className="sr-only">{t("booking.time.loading")}</span>
          {Array.from({ length: 8 }, (_, i) => (
            <div key={i} className="h-14 rounded-md bg-surface motion-safe:animate-pulse" />
          ))}
        </div>
      ) : result.kind === "error" ? (
        <Notice tone="danger">
          <span className="flex flex-wrap items-center gap-3">
            {result.message}
            <button
              type="button"
              className={secondaryButtonClass}
              onClick={() => setAttempt((n) => n + 1)}
            >
              {t("action.retry")}
            </button>
          </span>
        </Notice>
      ) : items.length === 0 ? (
        <p className="bv-type-body text-fg-muted">{t("waitlist-by-hand.emptyWeek")}</p>
      ) : ofDay.length === 0 ? (
        <p className="bv-type-body text-fg-muted">{t("waitlist-by-hand.emptyDay")}</p>
      ) : (
        (["morning", "afternoon", "evening"] as const).map((period) => {
          const inPeriod = ofDay.filter((s) => partOfDay(s.start, zone) === period);
          if (inPeriod.length === 0) return null;
          return (
            <fieldset key={period} className="flex flex-col gap-2">
              <legend className="bv-type-label mb-2 text-fg-muted">
                {t(`booking.time.${period}`)}
              </legend>
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
                {inPeriod.map((s) => {
                  const label = clock(s.start, zone, language, true);
                  const selected = chosen?.start === s.start && chosen.staffId === s.staffId;
                  return (
                    <button
                      type="button"
                      key={`${s.start}:${s.staffId}`}
                      aria-pressed={selected}
                      aria-label={
                        s.staffName
                          ? t("waitlist-by-hand.slotWith", {
                              time: `${label.primary}, ${label.secondary}`,
                              name: s.staffName,
                            })
                          : `${label.primary}, ${label.secondary}`
                      }
                      onClick={() => setChosen(s)}
                      className={`flex min-h-14 flex-col items-center justify-center rounded-md border px-2 py-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus ${
                        selected
                          ? "border-primary bg-primary text-on-primary"
                          : "border-border-strong bg-surface-raised text-fg hover:border-primary"
                      }`}
                    >
                      <span className="bv-type-label bv-numeric">{label.primary}</span>
                      <span
                        className={`bv-type-caption bv-numeric ${selected ? "" : "text-fg-muted"}`}
                      >
                        {label.secondary}
                      </span>
                    </button>
                  );
                })}
              </div>
            </fieldset>
          );
        })
      )}

      <p className="bv-type-body text-fg" aria-live="polite">
        {chosen
          ? t("waitlist-by-hand.chosen", {
              day: dualInline(dayOf(chosen.start, zone, language)),
              time: dualInline(clock(chosen.start, zone, language)),
              name: chosen.staffName ?? "",
            })
          : t("waitlist-by-hand.chooseFirst")}
      </p>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          className={buttonClass}
          disabled={!chosen || pending}
          aria-busy={pending}
          onClick={offer}
        >
          {t("waitlist-by-hand.confirm")}
        </button>
        <button type="button" className={secondaryButtonLargeClass} onClick={onClose}>
          {t("waitlist-by-hand.cancel")}
        </button>
      </div>
    </section>
  );
}
