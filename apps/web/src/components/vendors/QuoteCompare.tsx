"use client";

import { defaultDisplayPreferences, formatDualDate } from "@beavent/calendar";
import type { Language } from "@beavent/i18n";
import { calendarLanguage } from "@beavent/venue";
import {
  acceptConflict,
  answerRows,
  cancellationSentence,
  dualDay,
  MAX_VENDORS_PER_REQUEST,
  money,
  quoteLines,
  quoteRequestsPath,
  shortDay,
  vendorBookingPath,
  vendorPath,
  type AcceptConflict,
  type QuoteRequest,
  type VendorCard,
} from "@beavent/venue/vendors";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { Notice, primaryClass, quietDangerClass, secondaryClass } from "@/components/events/ui";
import { AnswerLabel } from "@/components/vendors/AnswerLabel";
import { translator } from "@/lib/i18n";
import {
  acceptVendorQuote,
  addVendorsToRequest,
  otherVendors,
  readQuoteRequest,
  withdrawQuoteRequest,
} from "@/lib/vendors/actions";
import { failureText } from "@/lib/vendors/message";

/**
 * The quotes of one request, side by side: each quote is an option, the chosen one shows its lines (what it is, the
 * deposit now, the rest and when) and the cancellation sentence, and "Accept and pay deposit" holds the vendor's day and
 * opens the payment page. Vendors that have not answered are listed with their state. While the request is open more
 * vendors can be asked, and it can be withdrawn.
 */
export function QuoteCompare({
  initial,
  language,
  now,
  wanted,
  sent,
}: {
  initial: QuoteRequest;
  language: Language;
  /** When the request was read (ms): what has expired is decided then, not during render. */
  now: number;
  /** The quote the person came for (from a list or a message). */
  wanted?: string;
  /** How many vendors the request just went to (the confirmation after sending). */
  sent?: number;
}) {
  const t = translator(language);
  const router = useRouter();
  const [request, setRequest] = useState(initial);
  const [at, setAt] = useState(now);
  const [chosen, setChosen] = useState<string | undefined>(wanted);
  const [refused, setRefused] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [withdrawing, setWithdrawing] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const rows = answerRows(request, at);
  const quotes = rows.filter((r) => r.state === "new");
  const others = rows.filter((r) => r.state !== "new");
  const selected = quotes.find((r) => r.vendor.quote?.id === chosen)?.vendor ?? quotes[0]?.vendor;
  const quote = selected?.quote;
  const open = request.status === "OPEN";
  const conflict: AcceptConflict | null = refused ? acceptConflict(request, refused, at) : null;
  const prefs = defaultDisplayPreferences(calendarLanguage(language), request.timezone);
  const dayOf = (instant: string) =>
    formatDualDate(instant, prefs, { weekday: true, year: false }).primary;

  const accept = () =>
    start(async () => {
      if (!quote) return;
      setProblem(null);
      const result = await acceptVendorQuote(language, quote.id);
      if (result.ok) {
        const url = result.value.payment.redirectUrl;
        if (url) window.location.assign(url);
        else router.push(vendorBookingPath(language, result.value.bookingId));
        return;
      }
      if (result.status === 409) {
        // The API's refusal has no reason code: what happened is read from the request as it is now.
        const fresh = await readQuoteRequest(language, request.id);
        if (fresh.ok) {
          setRequest(fresh.value);
          setAt(Date.now());
        }
        setRefused(quote.id);
        return;
      }
      setProblem(failureText(result, t, language, { 503: t("eventServices.payUnavailable") }));
    });

  const withdraw = () =>
    start(async () => {
      const result = await withdrawQuoteRequest(language, request.id);
      setWithdrawing(false);
      if (result.ok) {
        setRequest(result.value);
        setDone(t("eventServices.compare.withdrawn"));
      } else setProblem(failureText(result, t, language));
    });

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start lg:gap-12">
      <div className="flex min-w-0 flex-col gap-6">
        <section className="flex flex-col gap-1">
          <h1 className="bv-display-m">{t("eventServices.compare.title")}</h1>
          <p className="bv-type-body text-fg-muted">
            {t("eventServices.compare.summary", {
              type: t(`eventType.${request.eventType}`),
              date: shortDay(request.eventOn, language),
              guests: request.guests,
            })}
          </p>
          <p className="bv-type-caption text-fg-muted">
            {[
              dualDay(request.eventOn, language, { weekday: true, year: true }).secondary,
              request.place,
              request.budget
                ? t("vendorsWeb.request.budget", { amount: money(request.budget, language) })
                : "",
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {request.notes ? (
            <p className="bv-type-body mt-1 max-w-prose text-fg">{request.notes}</p>
          ) : null}
        </section>

        {sent && request.status === "OPEN" ? (
          <Notice tone="success">
            <span className="bv-type-body-strong">
              {t("eventServices.ask.sent", { count: sent })}
            </span>
            <span>{t("vendorsWeb.request.sentBody")}</span>
          </Notice>
        ) : null}
        {done ? <Notice tone="info">{done}</Notice> : null}
        {request.status === "BOOKED" || request.status === "ACCEPTING" ? (
          <Notice tone="info">
            {request.status === "BOOKED"
              ? t("eventServices.compare.booked")
              : t("eventServices.compare.paying")}
            {request.booking ? (
              <Link
                href={vendorBookingPath(language, request.booking.id)}
                className={secondaryClass}
              >
                {t("eventServices.compare.seeBooking")}
              </Link>
            ) : null}
          </Notice>
        ) : request.status !== "OPEN" && !done ? (
          <Notice tone="warning">{t("eventServices.compare.closed")}</Notice>
        ) : null}
        {conflict === "beingPaid" ? (
          <Notice tone="warning" alert>
            {t("eventServices.compare.beingPaid")}
          </Notice>
        ) : null}
        {conflict === "expired" && selected ? (
          <Notice tone="warning" alert>
            {t("eventServices.compare.expiredNow", { name: selected.vendorName })}
          </Notice>
        ) : null}
        {conflict === "dayTaken" ? (
          <Notice tone="warning" alert>
            <span className="bv-type-body-strong">{t("eventServices.compare.dayTaken.title")}</span>
            <span>
              {t("eventServices.compare.dayTaken.body", {
                name: selected?.vendorName ?? "",
                date: dualDay(request.eventOn, language, { weekday: true, year: false }).primary,
              })}
            </span>
          </Notice>
        ) : null}
        {problem ? (
          <Notice tone="danger" alert>
            {problem}
          </Notice>
        ) : null}

        {quotes.length > 0 ? (
          <section className="flex flex-col gap-2">
            <h2 className="bv-type-title1 text-fg">{t("vendorsWeb.request.quotes")}</h2>
            <fieldset>
              <legend className="sr-only">{t("vendorsWeb.request.quotes")}</legend>
              <ul className="divide-y divide-border border-y border-border">
                {quotes.map((row) => {
                  const q = row.vendor.quote!;
                  const on = q.id === quote?.id;
                  return (
                    <li key={q.id}>
                      <label className="flex min-h-16 cursor-pointer items-center gap-3 py-3 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-focus">
                        <input
                          type="radio"
                          name="quote"
                          checked={on}
                          onChange={() => setChosen(q.id)}
                          className="size-5 shrink-0 accent-primary"
                        />
                        <span className="flex min-w-0 flex-1 flex-col gap-1">
                          <span className={`bv-type-body ${on ? "font-semibold" : ""} text-fg`}>
                            {row.vendor.vendorName} · {money(q.total, language)}
                          </span>
                          <span className="bv-type-caption text-fg-muted">
                            {t("eventServices.compare.optionSub", {
                              description: q.description,
                              deposit: money(q.deposit, language),
                            })}
                          </span>
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </fieldset>
          </section>
        ) : open ? (
          <p className="bv-type-body text-fg-muted">{t("eventServices.compare.noneYet")}</p>
        ) : null}

        {selected && quote ? (
          <section className="flex flex-col gap-3" aria-live="polite">
            <h2 className="bv-type-title1 text-fg">{selected.vendorName}</h2>
            <p className="bv-type-caption text-fg-muted">
              {t("eventServices.compare.sent", {
                sent: dayOf(quote.sentAt),
                until: dayOf(quote.validUntil),
              })}
            </p>
            <dl className="divide-y divide-border border-y border-border">
              {quoteLines(quote, language, t).map((line) => (
                <div key={line.key} className="flex items-start justify-between gap-4 py-2">
                  <dt className="bv-type-body text-fg-muted">{line.label}</dt>
                  <dd className="bv-type-body-strong shrink-0 text-end text-fg">{line.value}</dd>
                </div>
              ))}
            </dl>
            {quote.note ? <p className="bv-type-body max-w-prose text-fg">{quote.note}</p> : null}
            <p className="bv-type-caption text-fg-muted">
              {cancellationSentence(quote.freeCancelOn, request.timezone, at, language, t)}
            </p>
            {selected.slug ? (
              <Link
                href={vendorPath(language, request.category.code, {
                  slug: selected.slug,
                  id: selected.vendorId,
                })}
                className="bv-type-label inline-flex min-h-12 items-center self-start text-primary underline underline-offset-4 hover:text-primary-pressed focus-visible:outline-2 focus-visible:outline-focus"
              >
                {t("vendorsWeb.request.vendorPage")}
              </Link>
            ) : null}
          </section>
        ) : null}

        {others.length > 0 ? (
          <section className="flex flex-col gap-2">
            <h2 className="bv-type-title2 text-fg">
              {t(quotes.length > 0 ? "vendorsWeb.request.others" : "vendorsWeb.request.asked")}
            </h2>
            <ul className="divide-y divide-border border-y border-border">
              {others.map(({ vendor, state }) => {
                const sub =
                  state === "waiting"
                    ? t("eventServices.compare.waitingNoTime")
                    : state === "declined"
                      ? t("eventServices.compare.declined")
                      : state === "expired"
                        ? t("eventServices.compare.expired")
                        : state === "choseOther"
                          ? t("eventServices.compare.choseOther")
                          : undefined;
                return (
                  <li
                    key={vendor.leadId}
                    className="flex min-h-16 items-center justify-between gap-4 py-3"
                  >
                    <span className="flex min-w-0 flex-col gap-1">
                      <span className="bv-type-body text-fg">{vendor.vendorName}</span>
                      {sub ? <span className="bv-type-caption text-fg-muted">{sub}</span> : null}
                    </span>
                    <AnswerLabel state={state} t={t} />
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}

        {open ? (
          <AddVendors
            request={request}
            language={language}
            onAdded={(next, count) => {
              setRequest(next);
              setDone(t("vendorsWeb.request.addDone", { count }));
            }}
          />
        ) : null}

        {open ? (
          withdrawing ? (
            <section
              role="dialog"
              aria-labelledby="withdraw-title"
              className="flex flex-col gap-3 rounded-lg border border-border p-4"
            >
              <h2 id="withdraw-title" className="bv-type-title2 text-fg">
                {t("eventServices.compare.withdraw.title")}
              </h2>
              <p className="bv-type-body text-fg">{t("eventServices.compare.withdraw.body")}</p>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  disabled={pending}
                  onClick={withdraw}
                  className="bv-type-label inline-flex min-h-12 items-center justify-center rounded-lg bg-danger px-5 text-on-danger focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                >
                  {t("eventServices.compare.withdraw.confirm")}
                </button>
                <button
                  type="button"
                  onClick={() => setWithdrawing(false)}
                  className={secondaryClass}
                >
                  {t("eventServices.compare.withdraw.keep")}
                </button>
              </div>
            </section>
          ) : (
            <button type="button" onClick={() => setWithdrawing(true)} className={quietDangerClass}>
              {t("eventServices.compare.withdraw")}
            </button>
          )
        ) : null}

        <Link
          href={quoteRequestsPath(language)}
          className="bv-type-label inline-flex min-h-12 items-center self-start text-primary underline underline-offset-4 hover:text-primary-pressed focus-visible:outline-2 focus-visible:outline-focus"
        >
          {t("vendorsWeb.back")}
        </Link>
      </div>

      {quote && open ? (
        <aside className="fixed inset-x-0 bottom-0 z-20 bg-surface-raised px-4 py-3 shadow-sticky lg:sticky lg:top-6 lg:bottom-auto lg:rounded-xl lg:p-6 lg:shadow-raised">
          <div className="flex flex-col gap-3">
            <p className="bv-type-title1 text-fg">
              {t("eventServices.compare.bar", { amount: money(quote.deposit, language) })}
              <span className="bv-type-caption block font-normal text-fg-muted">
                {t("eventServices.compare.barSub")}
              </span>
            </p>
            <button
              type="button"
              disabled={pending}
              onClick={accept}
              className={`${primaryClass} min-h-13`}
            >
              {pending ? t("vendorsWeb.request.accepting") : t("eventServices.compare.accept")}
            </button>
            <p className="bv-type-caption hidden text-fg-muted lg:block">
              {t("vendorsWeb.request.acceptNote")}
            </p>
          </div>
        </aside>
      ) : null}
    </div>
  );
}

/** More vendors of the same kind for an open request, up to the most a request can go to. */
function AddVendors({
  request,
  language,
  onAdded,
}: {
  request: QuoteRequest;
  language: Language;
  onAdded: (request: QuoteRequest, count: number) => void;
}) {
  const t = translator(language);
  const [found, setFound] = useState<VendorCard[] | null>(null);
  const [picked, setPicked] = useState<readonly string[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const asked = request.vendors.map((v) => v.vendorId);
  const room = MAX_VENDORS_PER_REQUEST - request.vendors.length;

  useEffect(() => {
    let cancelled = false;
    void otherVendors(
      language,
      request.category.code,
      { date: request.eventOn, guests: request.guests },
      "",
    ).then((list) => !cancelled && setFound(list ?? []));
    return () => {
      cancelled = true;
    };
  }, [language, request.category.code, request.eventOn, request.guests]);

  const candidates = (found ?? []).filter((v) => !asked.includes(v.id));
  if (found === null || candidates.length === 0) return null;
  const chosen = picked.filter((id) => candidates.some((v) => v.id === id));

  return (
    <section className="flex flex-col gap-2">
      <h2 className="bv-type-title2 text-fg">{t("vendorsWeb.request.addTitle")}</h2>
      {room <= 0 ? (
        <p className="bv-type-caption text-fg-muted">{t("vendorsWeb.request.addFull")}</p>
      ) : (
        <>
          <p className="bv-type-caption text-fg-muted">
            {t("eventServices.ask.moreBody", { max: MAX_VENDORS_PER_REQUEST })}
          </p>
          <ul className="divide-y divide-border border-y border-border">
            {candidates.map((v) => {
              const on = chosen.includes(v.id);
              const full = !on && chosen.length >= room;
              return (
                <li key={v.id}>
                  <label
                    className={`flex min-h-14 cursor-pointer items-center gap-3 py-2 ${full ? "opacity-50" : ""}`}
                  >
                    <input
                      type="checkbox"
                      checked={on}
                      disabled={full}
                      onChange={() =>
                        setPicked(on ? chosen.filter((id) => id !== v.id) : [...chosen, v.id])
                      }
                      className="size-5 shrink-0 accent-primary"
                    />
                    <span className="flex min-w-0 flex-col">
                      <span className="bv-type-body text-fg">{v.name}</span>
                      <span className="bv-type-caption text-fg-muted">
                        {[v.area, v.rating ? v.rating.toFixed(1) : undefined]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
          {problem ? (
            <p role="alert" className="bv-type-label text-danger">
              {problem}
            </p>
          ) : null}
          {chosen.length > 0 ? (
            <button
              type="button"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  setProblem(null);
                  const result = await addVendorsToRequest(language, request.id, [...chosen]);
                  if (result.ok) {
                    setPicked([]);
                    onAdded(result.value, chosen.length);
                  } else
                    setProblem(
                      failureText(result, t, language, {
                        409: t("eventServices.ask.error.refused"),
                      }),
                    );
                })
              }
              className={`${secondaryClass} self-start`}
            >
              {t("vendorsWeb.request.addSend", { count: chosen.length })}
            </button>
          ) : null}
        </>
      )}
    </section>
  );
}
