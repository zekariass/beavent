"use client";

import type { Schemas } from "@beavent/api-client";
import { defaultDisplayPreferences, formatDualDate, formatDualTime } from "@beavent/calendar";
import { createTranslator, formatDuration, type Language } from "@beavent/i18n";
import { calendarLanguage, dualInline, pick, price, type Venue } from "@beavent/venue";
import { useEffect, useMemo, useState, useSyncExternalStore, useTransition } from "react";
import { DayStrip, TimeGrid, addDays, localDateOf, todayIn } from "@/components/booking/time";
import {
  ServicesStep,
  type Picked,
} from "@/app/(site)/[lang]/b/[business]/[location]/book/BookingFlow";
import { EMBED_SOURCE, parentOrigin, type EmbedMessage } from "@/lib/embed";
import {
  bookEmbedded,
  findTimes,
  holdTime,
  releaseHold,
  requestCode,
  verifyCode,
  type Booked,
  type ItemChoice,
} from "./actions";

type Step = "services" | "pro" | "time" | "review" | "done";

const primaryButton =
  "bv-type-label inline-flex min-h-12 items-center justify-center rounded-md bg-brand-gradient px-5 text-on-gradient hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:bg-none disabled:bg-surface disabled:text-fg-subtle";
const secondaryButton =
  "bv-type-label inline-flex min-h-12 items-center justify-center rounded-md border border-border-strong bg-surface-raised px-4 text-fg hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";
const input =
  "bv-type-body min-h-12 w-full rounded-md border border-border-strong bg-surface-raised px-3 text-fg focus-visible:outline-2 focus-visible:outline-focus";

const subscribeOnline = (notify: () => void) => {
  window.addEventListener("online", notify);
  window.addEventListener("offline", notify);
  return () => {
    window.removeEventListener("online", notify);
    window.removeEventListener("offline", notify);
  };
};

/**
 * The booking flow of the embeddable widget (plan 8.6): services, professional (when there is a choice), time, and one
 * review step with the phone code. No site header, no account, no cookie: the person proves their phone for this one
 * booking and nothing is kept. It tells the page around it its height and, once, that a booking was made, to the one
 * listed origin that frames it (see `lib/embed.ts`).
 */
export function EmbedBooking({
  venue,
  language,
  allowedOrigins,
  siteName,
}: {
  venue: Venue;
  language: Language;
  allowedOrigins: string[];
  siteName: string;
}) {
  const t = useMemo(() => createTranslator(language), [language]);
  const prefs = useMemo(
    () => defaultDisplayPreferences(calendarLanguage(language), venue.timezone),
    [language, venue.timezone],
  );
  const services = useMemo(() => venue.groups.flatMap((g) => g.services), [venue]);
  const byId = useMemo(() => new Map(services.map((s) => [s.id, s])), [services]);
  const online = useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  );

  const [picked, setPicked] = useState<Picked[]>([]);
  const [staffId, setStaffId] = useState<string | null>(null);
  const [step, setStep] = useState<Step>("services");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const pros = venue.team.filter((p) => picked.every((x) => p.serviceIds.includes(x.serviceId)));
  const steps: Step[] =
    pros.length > 1 ? ["services", "pro", "time", "review"] : ["services", "time", "review"];
  const index = steps.indexOf(step);
  const choices: ItemChoice[] = picked.map((p) => ({
    variantId: p.variantId,
    addonIds: p.addonIds,
    staffId: staffId && pros.some((x) => x.id === staffId) ? staffId : undefined,
  }));

  const lines = picked.map((p) => {
    const service = byId.get(p.serviceId)!;
    const variant = service.variants.find((v) => v.id === p.variantId)!;
    return { service, variant, addons: service.addOns.filter((a) => p.addonIds.includes(a.id)) };
  });
  const currency = lines[0]?.variant.currency ?? "ETB";
  const totalMin = lines.reduce(
    (sum, l) => sum + l.variant.priceMinMinor + l.addons.reduce((s, a) => s + a.priceMinor, 0),
    0,
  );
  const varies = lines.some(
    (l) => l.variant.priceMinMinor !== l.variant.priceMaxMinor || l.variant.priceType === "FROM",
  );
  const minutes = lines.reduce(
    (sum, l) =>
      sum + l.variant.durationMinutes + l.addons.reduce((s, a) => s + a.durationMinutes, 0),
    0,
  );

  // --- time ------------------------------------------------------------------------------------------------
  const firstDay = todayIn(venue.timezone);
  const [weekStart, setWeekStart] = useState(firstDay);
  const [refresh, setRefresh] = useState(0);
  const [pickedDay, setDay] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<{
    key: string;
    slots: Schemas["AvailabilitySlot"][];
    /** The last date that can be booked online (the strictest of the chosen services). */
    until: string;
  } | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [timesFailed, setTimesFailed] = useState<string | null>(null);
  const choiceKey = JSON.stringify(choices);
  const question = `${choiceKey}|${weekStart}|${refresh}`;
  const slots = loaded?.key === question ? loaded.slots : null;
  const until = loaded?.until;
  const laterWeekOut = until !== undefined && addDays(weekStart, 7) > until;

  useEffect(() => {
    if (step !== "time") return;
    let cancelled = false;
    findTimes(
      language,
      venue.locationId,
      JSON.parse(choiceKey) as ItemChoice[],
      weekStart,
      addDays(weekStart, 6),
    )
      .then((r) => {
        if (cancelled) return;
        if (r.ok) {
          setTimesFailed(null);
          setLoaded({ key: question, slots: r.slots, until: r.bookableUntil });
        } else setTimesFailed(question);
      })
      .catch(() => !cancelled && setTimesFailed(question));
    return () => {
      cancelled = true;
    };
  }, [step, weekStart, choiceKey, question, venue.locationId, language]);

  const daysWithTimes = new Set((slots ?? []).map((s) => localDateOf(s.start, venue.timezone)));
  const day = pickedDay ?? [...daysWithTimes].sort()[0] ?? weekStart;
  const daySlots = (slots ?? []).filter((s) => localDateOf(s.start, venue.timezone) === day);
  const nextDay = [...daysWithTimes].sort().find((d) => d > day);

  // --- review ----------------------------------------------------------------------------------------------
  const [hold, setHold] = useState<Schemas["Hold"] | null>(null);
  // Judged when the hold is taken (an event), not on every render: a time inside the window has no free cancellation.
  const [freeCancellationOpen, setFreeCancellationOpen] = useState(true);
  const [now, setNow] = useState(() => Date.now());
  const [note, setNote] = useState("");
  const [news, setNews] = useState(false);
  const [phone, setPhone] = useState("");
  const [challenge, setChallenge] = useState<{ id: string; phone: string } | null>(null);
  const [code, setCode] = useState("");
  // The access token of this one booking: memory only, never stored, gone with the page.
  const [token, setToken] = useState<string | null>(null);
  const [askName, setAskName] = useState(false);
  const [givenName, setGivenName] = useState("");
  const [fatherName, setFatherName] = useState("");
  const [done, setDone] = useState<Booked | null>(null);

  useEffect(() => {
    if (step !== "review") return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [step]);
  const expired = hold != null && new Date(hold.expiresAt).getTime() <= now;

  const go = (next: Step) => {
    setError(null);
    setStep(next);
  };
  const back = () => {
    if (step === "review" && hold) {
      void releaseHold(venue.locationId, hold.holdId, hold.holderKey);
      setHold(null);
    }
    const previous = steps[index - 1];
    if (previous) go(previous);
  };

  const holdChosen = () =>
    start(async () => {
      if (!chosen) return;
      const r = await holdTime(language, venue.locationId, choices, chosen).catch(() => null);
      if (r?.ok) {
        setHold(r.hold);
        setFreeCancellationOpen(
          Date.parse(r.hold.booking.policy.freeCancellationUntil) > Date.now(),
        );
        go("review");
      } else if (r?.code === "SLOT_TAKEN") {
        setError(t("booking.time.taken"));
        setChosen(null);
        setRefresh((n) => n + 1);
      } else {
        setError(r?.message || t("booking.error"));
      }
    });

  const askForCode = () =>
    start(async () => {
      const r = await requestCode(language, phone).catch(() => null);
      if (r?.ok) {
        setError(null);
        setChallenge({ id: r.challengeId, phone: r.phone });
      } else setError(r?.message || t("booking.error"));
    });

  const confirm = () =>
    start(async () => {
      if (!hold) return;
      let access = token;
      if (!access) {
        if (!challenge) return;
        const verified = await verifyCode(language, challenge.id, code).catch(() => null);
        if (!verified?.ok) {
          setError(verified?.message || t("booking.error"));
          return;
        }
        access = verified.accessToken;
        setToken(access);
      }
      const r = await bookEmbedded(language, access, {
        locationId: venue.locationId,
        holdId: hold.holdId,
        holderKey: hold.holderKey,
        note,
        marketingWording: news
          ? t("booking.review.news", { business: venue.businessName })
          : undefined,
        ...(askName ? { givenName, fatherName } : {}),
      }).catch(() => null);
      if (r?.ok) {
        setToken(null);
        setDone(r);
        go("done");
      } else if (r?.code === "NAME_NEEDED") {
        setAskName(true);
      } else if (r?.code === "HOLD_EXPIRED") {
        setHold(null);
        setChosen(null);
        go("time");
        setError(t("booking.review.expired"));
      } else if (r?.code === "PATCH_TEST_REQUIRED") {
        setError(t("booking.patchTest"));
      } else {
        setError(r?.message || t("booking.error"));
      }
    });

  const requiresApproval = hold?.booking.policy.requiresApproval ?? venue.policy.requiresApproval;
  const bookLabel = hold?.payment
    ? hold.payment.atVenueMinor > 0
      ? t("booking.review.payAndBook")
      : t("booking.review.payFullAndBook")
    : requiresApproval
      ? t("booking.review.requestBook")
      : t("booking.review.book");
  const codeLabel = hold?.payment
    ? t("booking.signIn.payWithCode")
    : requiresApproval
      ? t("booking.signIn.requestWithCode")
      : t("booking.signIn.bookWithCode");
  const venueHref = `/${language}/b/${venue.businessSlug}/${venue.locationSlug}`;
  const timeText = (iso: string) => formatDualTime(iso, prefs);
  const dateText = (iso: string) => formatDualDate(iso, prefs, { weekday: true });
  const itemName = (variantId: string, fallback: string, variantFallback?: string | null) => {
    const service = services.find((s) => s.variants.some((v) => v.id === variantId));
    const variant = service?.variants.find((v) => v.id === variantId);
    const name = service ? pick(service.name, language) : fallback;
    const option = variant ? pick(variant.name, language) : (variantFallback ?? "");
    return option ? `${name} · ${option}` : name;
  };

  // --- the page around the frame ---------------------------------------------------------------------------
  // Only a listed origin that is the frame's parent is ever written to; standing alone, nothing is sent.
  const target = useSyncExternalStore(
    () => () => {},
    () => {
      if (window.parent === window) return null;
      const ancestors = Array.from(
        (window.location as Location & { ancestorOrigins?: DOMStringList }).ancestorOrigins ?? [],
      );
      return parentOrigin(allowedOrigins, ancestors, document.referrer);
    },
    () => null,
  );
  useEffect(() => {
    if (!target) return;
    const send = () => {
      const message: EmbedMessage = {
        source: EMBED_SOURCE,
        version: 1,
        type: "resize",
        height: Math.ceil(document.body.getBoundingClientRect().height),
      };
      window.parent.postMessage(message, target);
    };
    send();
    const observer = new ResizeObserver(send);
    observer.observe(document.body);
    return () => observer.disconnect();
  }, [target]);
  useEffect(() => {
    if (!target || !done) return;
    const message: EmbedMessage = {
      source: EMBED_SOURCE,
      version: 1,
      type: "booked",
      status: done.appointment.status,
      reference: done.appointment.reference,
    };
    window.parent.postMessage(message, target);
  }, [target, done]);

  const total =
    lines.length > 0
      ? varies
        ? t("venue.from", { price: price(totalMin, currency, language) })
        : price(totalMin, currency, language)
      : "";

  const footer = (
    <p className="bv-type-caption text-fg-muted">
      <a
        href={venueHref}
        target="_blank"
        rel="noopener noreferrer"
        className="underline underline-offset-4"
      >
        {t("embed.poweredBy", { name: siteName })}
      </a>
    </p>
  );

  /** The widget's own header (W-PU-10): who runs the booking, and a way out to the full page. */
  const brandRow = (
    <div className="bv-type-caption flex items-center justify-between gap-4 text-fg-muted">
      <span>{t("embed.poweredBy", { name: siteName })}</span>
      <a
        href={venueHref}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex min-h-8 items-center font-medium text-primary underline-offset-4 hover:underline"
      >
        {t("embed.openOnBeavent", { name: siteName })}
      </a>
    </div>
  );

  if (step === "done" && done) {
    const { appointment, payUrl } = done;
    const requested = appointment.status === "REQUESTED";
    const unpaid = appointment.status === "PENDING_PAYMENT";
    return (
      <div className="mx-auto flex w-full max-w-xl flex-col gap-6 px-4 py-6">
        <h1 className="bv-type-title1 text-fg" role="status">
          {requested ? t("booking.done.requested") : t("booking.done.booked")}
        </h1>
        <p className="bv-type-body-strong text-fg">
          {t("booking.done.reference", { reference: appointment.reference })}
        </p>
        <div className="flex flex-col">
          <span className="bv-type-body text-fg">
            {dateText(appointment.booking.start).primary} ·{" "}
            {timeText(appointment.booking.start).primary}
          </span>
          <span className="bv-type-caption text-fg-muted">
            {dateText(appointment.booking.start).secondary} ·{" "}
            {timeText(appointment.booking.start).secondary}
          </span>
        </div>
        <ul className="divide-y divide-border border-y border-border">
          {appointment.booking.items.map((i) => (
            <li key={i.variantId + i.start} className="flex justify-between gap-4 py-3">
              <span className="flex flex-col">
                <span className="bv-type-body text-fg">
                  {itemName(i.variantId, i.serviceName, i.variantName)}
                </span>
                <span className="bv-type-caption text-fg-muted">
                  {t("booking.review.with", { name: i.staffName })}
                </span>
              </span>
              <span className="bv-type-body text-fg">
                {price(
                  i.priceMinor + i.addons.reduce((s, a) => s + a.priceMinor, 0),
                  i.currency,
                  language,
                )}
              </span>
            </li>
          ))}
        </ul>
        {unpaid ? (
          <div className="flex flex-col gap-3">
            <h2 className="bv-type-title2 text-fg">{t("embed.pay.title")}</h2>
            <p className="bv-type-body text-fg-muted">
              {payUrl ? t("embed.pay.body") : t("embed.pay.unavailable", { name: siteName })}
            </p>
            <a
              href={payUrl ?? `/${language}/account/bookings/${appointment.id}/payment`}
              target="_blank"
              rel="noopener noreferrer"
              className={primaryButton}
            >
              {payUrl ? t("embed.pay.button") : t("embed.openOnBeavent", { name: siteName })}
            </a>
          </div>
        ) : (
          <p className="bv-type-body text-fg-muted">
            {requested ? t("booking.done.requestMessage") : t("booking.done.message")}
          </p>
        )}
        {footer}
      </div>
    );
  }

  const continueLabel = t("booking.continue");
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-6 px-4 py-4">
      {brandRow}
      <div className="flex min-h-12 items-center justify-between gap-4">
        {index > 0 ? (
          <button type="button" onClick={back} className={`${secondaryButton} border-0 px-2`}>
            ‹ {t("booking.back")}
          </button>
        ) : (
          <span />
        )}
        <span className="bv-type-caption text-fg-muted">
          {t("booking.step", { n: index + 1, total: steps.length })}
        </span>
      </div>

      {!online ? (
        <p role="status" className="bv-type-body rounded-lg bg-warning-subtle px-4 py-3 text-fg">
          {t("embed.offline")}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="bv-type-body rounded-lg bg-danger-subtle px-4 py-3 text-fg">
          {error}
        </p>
      ) : null}

      {step === "services" ? (
        <>
          <ServicesStep
            venue={venue}
            language={language}
            picked={picked}
            setPicked={setPicked}
            t={t}
          />
          <div className="flex items-center justify-between gap-4 border-t border-border pt-4">
            <span className="flex flex-col">
              <span className="bv-type-body-strong text-fg">{total}</span>
              <span className="bv-type-caption text-fg-muted">
                {lines.length > 0
                  ? `${t("booking.services.count", { count: lines.length })} · ${formatDuration(minutes, t)}`
                  : t("booking.services.empty")}
              </span>
            </span>
            <button
              type="button"
              className={primaryButton}
              disabled={picked.length === 0}
              onClick={() => go(steps[index + 1]!)}
            >
              {continueLabel}
            </button>
          </div>
        </>
      ) : null}

      {step === "pro" ? (
        <section className="flex flex-col gap-4">
          <h1 className="bv-type-title1 text-fg">{t("booking.pro.title")}</h1>
          <fieldset className="divide-y divide-border border-y border-border">
            <legend className="sr-only">{t("booking.pro.title")}</legend>
            {[
              { id: null, name: t("booking.pro.anyone"), hint: t("booking.pro.anyoneHint") },
              ...pros.map((p) => ({ id: p.id, name: p.displayName, hint: p.jobTitle ?? "" })),
            ].map((option) => (
              <label
                key={option.id ?? "any"}
                className="flex min-h-14 cursor-pointer items-center gap-4 py-3"
              >
                <input
                  type="radio"
                  name="pro"
                  className="size-5 accent-[var(--bv-color-primary)]"
                  checked={staffId === option.id}
                  onChange={() => setStaffId(option.id)}
                />
                <span className="flex flex-col">
                  <span className="bv-type-body text-fg">{option.name}</span>
                  {option.hint ? (
                    <span className="bv-type-caption text-fg-muted">{option.hint}</span>
                  ) : null}
                </span>
              </label>
            ))}
          </fieldset>
          <button type="button" className={primaryButton} onClick={() => go("time")}>
            {continueLabel}
          </button>
        </section>
      ) : null}

      {step === "time" ? (
        <section className="flex flex-col gap-4">
          <h1 className="bv-type-title1 text-fg">{t("booking.time.title")}</h1>
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              className={`${secondaryButton} border-0 px-2`}
              disabled={weekStart <= firstDay}
              onClick={() => {
                setWeekStart(addDays(weekStart, -7) < firstDay ? firstDay : addDays(weekStart, -7));
                setDay(null);
                setChosen(null);
              }}
            >
              ‹ {t("booking.time.earlierWeek")}
            </button>
            <button
              type="button"
              className={`${secondaryButton} border-0 px-2`}
              disabled={laterWeekOut}
              onClick={() => {
                setWeekStart(addDays(weekStart, 7));
                setDay(null);
                setChosen(null);
              }}
            >
              {t("booking.time.laterWeek")} ›
            </button>
          </div>
          <DayStrip
            from={weekStart}
            until={until}
            selected={day}
            language={language}
            withTimes={slots ? daysWithTimes : null}
            onSelect={(d) => {
              setDay(d);
              setChosen(null);
            }}
          />
          {timesFailed === question ? (
            <div className="flex flex-col items-start gap-3">
              <p role="alert" className="bv-type-body text-fg">
                {t("booking.error")}
              </p>
              <button
                type="button"
                className={secondaryButton}
                onClick={() => {
                  setTimesFailed(null);
                  setRefresh((n) => n + 1);
                }}
              >
                {t("embed.retry")}
              </button>
            </div>
          ) : slots == null ? (
            <div aria-busy="true" className="grid grid-cols-3 gap-2">
              <span className="sr-only">{t("booking.time.loading")}</span>
              {Array.from({ length: 6 }, (_, i) => (
                <div key={i} className="h-14 rounded-lg bg-surface motion-safe:animate-pulse" />
              ))}
            </div>
          ) : daySlots.length === 0 ? (
            <div className="flex flex-col items-start gap-3">
              <p className="bv-type-body text-fg-muted">
                {daysWithTimes.size === 0 ? t("booking.time.noneThisWeek") : t("booking.time.none")}
              </p>
              {nextDay ? (
                <button type="button" className={secondaryButton} onClick={() => setDay(nextDay)}>
                  {t("booking.time.next", {
                    date: formatDualDate(
                      {
                        year: Number(nextDay.slice(0, 4)),
                        month: Number(nextDay.slice(5, 7)),
                        day: Number(nextDay.slice(8, 10)),
                      },
                      prefs,
                      { weekday: true },
                    ).primary,
                  })}
                </button>
              ) : daysWithTimes.size === 0 ? (
                <button
                  type="button"
                  className={secondaryButton}
                  disabled={laterWeekOut}
                  onClick={() => {
                    setWeekStart(addDays(weekStart, 7));
                    setDay(null);
                  }}
                >
                  {t("booking.time.laterWeek")} ›
                </button>
              ) : null}
            </div>
          ) : (
            <TimeGrid
              slots={daySlots}
              timeZone={venue.timezone}
              language={language}
              chosen={chosen}
              onChoose={setChosen}
            />
          )}
          <div className="flex items-center justify-between gap-4 border-t border-border pt-4">
            <span className="bv-type-body-strong text-fg">{total}</span>
            <button
              type="button"
              className={primaryButton}
              disabled={!chosen || pending}
              onClick={holdChosen}
            >
              {continueLabel}
            </button>
          </div>
        </section>
      ) : null}

      {step === "review" && hold ? (
        <section className="flex flex-col gap-6">
          <h1 className="bv-type-title1 text-fg">{t("booking.review.title")}</h1>
          <ul className="divide-y divide-border border-y border-border">
            {hold.booking.items.map((i) => (
              <li key={i.variantId + i.start} className="flex justify-between gap-4 py-3">
                <span className="flex flex-col">
                  <span className="bv-type-body text-fg">
                    {itemName(i.variantId, i.serviceName, i.variantName)}
                  </span>
                  <span className="bv-type-caption text-fg-muted">
                    {dualInline(dateText(i.start))} · {dualInline(timeText(i.start))} ·{" "}
                    {t("booking.review.with", { name: i.staffName })}
                  </span>
                </span>
                <span className="bv-type-body text-fg">
                  {price(
                    i.priceMinor + i.addons.reduce((s, a) => s + a.priceMinor, 0),
                    i.currency,
                    language,
                  )}
                </span>
              </li>
            ))}
          </ul>
          <div className="flex items-center justify-between">
            <span className="bv-type-body-strong text-fg">{t("booking.review.total")}</span>
            <span className="bv-type-body-strong text-fg">
              {price(hold.booking.totalMinor, hold.booking.currency, language)}
            </span>
          </div>
          {hold.payment ? (
            <div className="flex flex-col gap-2 border-y border-border py-3">
              <div className="flex justify-between gap-4">
                <span className="bv-type-body-strong text-fg">{t("booking.review.payNow")}</span>
                <span className="bv-type-body-strong text-fg">
                  {price(hold.payment.depositMinor, hold.payment.currency, language)}
                </span>
              </div>
              {hold.payment.atVenueMinor > 0 ? (
                <div className="flex justify-between gap-4">
                  <span className="bv-type-body text-fg-muted">
                    {t("booking.review.atVenueAmount")}
                  </span>
                  <span className="bv-type-body text-fg-muted">
                    {price(hold.payment.atVenueMinor, hold.payment.currency, language)}
                  </span>
                </div>
              ) : null}
              <p className="bv-type-caption text-fg-muted">
                {hold.payment.atVenueMinor > 0
                  ? t("booking.review.depositNote")
                  : t("booking.review.fullNote")}
              </p>
            </div>
          ) : null}
          <ul className="bv-type-body flex flex-col gap-2 text-fg">
            {hold.booking.policy.allowPayAtVenue && !hold.payment ? (
              <li>{t("booking.review.payAtVenue")}</li>
            ) : null}
            {hold.booking.policy.cancellationWindowMinutes > 0 ? (
              <li>
                {freeCancellationOpen
                  ? t("booking.review.freeUntil", {
                      time: `${dateText(hold.booking.policy.freeCancellationUntil).primary}, ${
                        timeText(hold.booking.policy.freeCancellationUntil).primary
                      }`,
                    })
                  : t("booking.review.freeEnded")}
              </li>
            ) : null}
            {hold.booking.policy.cancellationWindowMinutes > 0 &&
            hold.booking.policy.lateCancelFeePercent ? (
              <li>
                {t(freeCancellationOpen ? "booking.review.lateFee" : "booking.review.lateFeeNow", {
                  percent: hold.booking.policy.lateCancelFeePercent,
                })}
              </li>
            ) : null}
            {requiresApproval ? <li>{t("booking.review.request")}</li> : null}
          </ul>
          <p className="bv-type-caption text-fg-muted" aria-live="polite">
            {expired
              ? t("booking.review.expired")
              : t("booking.review.held", { time: timeText(hold.expiresAt).primary })}
          </p>
          <label className="flex flex-col gap-2">
            <span className="bv-type-label text-fg">{t("booking.review.note")}</span>
            <textarea
              value={note}
              maxLength={500}
              onChange={(e) => setNote(e.target.value)}
              rows={3}
              className={`${input} py-2`}
            />
          </label>
          <label className="flex min-h-12 items-start gap-3">
            <input
              type="checkbox"
              checked={news}
              onChange={(e) => setNews(e.target.checked)}
              aria-describedby="news-hint"
              className="mt-1 size-5 shrink-0 accent-primary"
            />
            <span className="flex flex-col gap-1">
              <span className="bv-type-body text-fg">
                {t("booking.review.news", { business: venue.businessName })}
              </span>
              <span id="news-hint" className="bv-type-caption text-fg-muted">
                {t("booking.review.newsHint")}
              </span>
            </span>
          </label>

          {askName ? (
            <div className="flex flex-col gap-3">
              <h2 className="bv-type-title2 text-fg">{t("signIn.name.title")}</h2>
              <label className="flex flex-col gap-2">
                <span className="bv-type-label text-fg">{t("signIn.name.given")}</span>
                <input
                  value={givenName}
                  onChange={(e) => setGivenName(e.target.value)}
                  autoComplete="given-name"
                  maxLength={100}
                  required
                  className={input}
                />
              </label>
              <label className="flex flex-col gap-2">
                <span className="bv-type-label text-fg">{t("signIn.name.father")}</span>
                <input
                  value={fatherName}
                  onChange={(e) => setFatherName(e.target.value)}
                  autoComplete="family-name"
                  maxLength={100}
                  aria-describedby="father-name-hint"
                  className={input}
                />
                <span id="father-name-hint" className="bv-type-caption text-fg-muted">
                  {t("signIn.name.fatherHint")}
                </span>
              </label>
              <button
                type="button"
                className={primaryButton}
                disabled={pending || expired || !givenName.trim()}
                onClick={confirm}
              >
                {bookLabel}
              </button>
            </div>
          ) : challenge ? (
            <div className="flex flex-col gap-3">
              <label className="flex flex-col gap-2">
                <span className="bv-type-label text-fg">
                  {t("booking.signIn.code", { phone: challenge.phone })}
                </span>
                <input
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  className={input}
                />
              </label>
              <button
                type="button"
                className={primaryButton}
                disabled={pending || expired || code.trim().length < 4}
                onClick={confirm}
              >
                {codeLabel}
              </button>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <p className="bv-type-body text-fg-muted">{t("booking.signIn.intro")}</p>
              <label className="flex flex-col gap-2">
                <span className="bv-type-label text-fg">{t("booking.signIn.phone")}</span>
                <input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  inputMode="tel"
                  autoComplete="tel"
                  placeholder="09…"
                  className={input}
                />
              </label>
              <button
                type="button"
                className={primaryButton}
                disabled={pending || expired || phone.trim().length < 9}
                onClick={askForCode}
              >
                {t("booking.signIn.send")}
              </button>
            </div>
          )}
        </section>
      ) : null}
    </div>
  );
}
