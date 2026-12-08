"use client";

import type { Schemas } from "@beavent/api-client";
import { createTranslator, type Language } from "@beavent/i18n";
import { money, parse, toPlainAmount } from "@beavent/money";
import { eventStartText, price } from "@beavent/venue";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { PhoneSignIn } from "@/components/customer/PhoneSignIn";
import { ClaimGuestOrders } from "@/components/events/ClaimGuestOrders";
import {
  Notice,
  bar,
  inputClass,
  primaryClass,
  quietClass,
  secondaryClass,
  useOnline,
} from "@/components/events/ui";
import { eventText } from "@/lib/event-text";
import {
  placeGuestOrder,
  placeMemberOrder,
  quoteTickets,
  sendGuestCode,
  startOrderPayment,
  unlockTickets,
  type CheckoutAnswer,
  type CheckoutExtra,
  type CheckoutHolder,
  type EventOrder,
  type EventQuote,
  type TicketChoice,
} from "@/lib/events/actions";

type Option = Schemas["TicketOption"];
type Question = Schemas["AskedQuestion"];
type Extra = Schemas["ExtraOffer"];

/** What one ticket costs the buyer all in (fees and tax), from the price endpoint, for the types that have one. */
export type AllInPrice = { totalMinor: number; feesMinor: number };

type Loaded = { key: string; quote: EventQuote } | { key: string; error: string };

const QUOTE_DELAY_MS = 300;

/**
 * Buying tickets on the event page (E-07 to E-10 on the web): steppers with the all-in price from the price endpoint,
 * then the buyer's details (signed in, or a guest with a code to their phone; sign-in is inline, DD10), then the order.
 * A free order is confirmed at once; a paid one goes to the payment provider and returns to the order page.
 */
export function TicketPicker({
  language,
  organizer,
  event,
  sourceLanguage,
  zone,
  occurrenceId,
  startsAt,
  showDate,
  items: listed,
  allIn,
  questions,
  extras,
  initialCode,
  initialAccess,
  salesPaused,
  open,
  maxPerOrder,
  refundText,
  signedInAs,
  guestOrderCount,
}: {
  language: Language;
  organizer: string;
  event: string;
  sourceLanguage: string;
  zone: string;
  occurrenceId: string;
  startsAt: string;
  /** Several dates: say which one the tickets are for. */
  showDate: boolean;
  items: Option[];
  allIn: Record<string, AllInPrice>;
  /** The organizer's add-ons for pickup at the event, with how many are left on this date. */
  extras: Extra[];
  /** A code the address carried (`?code=`), else empty. */
  initialCode: string;
  /** That code was an access code (it unlocked tickets); otherwise it is tried as a promo code. */
  initialAccess: boolean;
  /** Online sales of paid tickets are paused (the organizer's cap before their first event); free tickets go on. */
  salesPaused: boolean;
  /** What the organizer asks buyers: once for the order, or for each ticket of a type that needs the person's name. */
  questions: Question[];
  /** Whether the event sells right now (published); otherwise the list is shown and nothing can be chosen. */
  open: boolean;
  maxPerOrder: number;
  refundText: string;
  /** The signed-in person's name or phone, or `null`. */
  signedInAs: string | null;
  /** Guest orders this browser still holds a key for. */
  guestOrderCount: number;
}) {
  const t = useMemo(() => createTranslator(language), [language]);
  const router = useRouter();
  const online = useOnline();
  const [step, setStep] = useState<"pick" | "details" | "extras">("pick");

  // One field for a promo code or an access code (the design's code sheet): an access code unlocks the hidden ticket
  // types the organizer made for it, and they join the list; any other code is tried as a promo code with the price.
  const [accessCode, setAccessCode] = useState(initialAccess ? initialCode : "");
  const [codeOpen, setCodeOpen] = useState(initialCode !== "");
  const [codeText, setCodeText] = useState(initialCode);
  const [codeBusy, setCodeBusy] = useState(false);
  const [codeNote, setCodeNote] = useState<"ACCESS" | "PROMO" | "RATE" | "ERROR" | null>(
    initialCode === "" ? null : initialAccess ? "ACCESS" : "PROMO",
  );
  const [unlockedItems, setUnlockedItems] = useState<Option[]>([]);
  const items = [...listed, ...unlockedItems.filter((u) => !listed.some((x) => x.id === u.id))];
  const applyCode = async () => {
    const typed = codeText.trim();
    if (!typed || codeBusy) return;
    setCodeBusy(true);
    const r = await unlockTickets(language, organizer, event, occurrenceId, typed).catch(
      () => null,
    );
    setCodeBusy(false);
    if (!r?.ok) {
      setCodeNote(r?.code === "RATE_LIMITED" ? "RATE" : "ERROR");
      return;
    }
    if (r.value.accessCodeStatus === "APPLIED") {
      setAccessCode(typed);
      setUnlockedItems(r.value.items.filter((x) => x.unlocked));
      setCodeNote("ACCESS");
    } else {
      // Not an access code: it may be a promo code, which the price check will say.
      setPromo(typed);
      setCodeNote("PROMO");
    }
  };

  // While the cap on online sales is reached, only free tickets can be taken.
  const sellable = (o: Option) =>
    open && o.state === "ON_SALE" && !(salesPaused && o.pricing !== "FREE");
  const lone = items.length === 1 && items[0]!.pricing === "FREE" && sellable(items[0]!);
  const [qty, setQty] = useState<Record<string, number>>(() =>
    lone ? { [items[0]!.id]: Math.max(1, items[0]!.minPerOrder) } : {},
  );
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [extraQty, setExtraQty] = useState<Record<string, number>>({});
  const [promo, setPromo] = useState(initialAccess ? "" : initialCode);
  const [retry, setRetry] = useState(0);

  const orderMax = Math.max(1, maxPerOrder);
  const capOf = (o: Option) => Math.min(o.maxPerOrder, o.left ?? Infinity, orderMax);
  /** What is chosen, held within what can be bought (the list may have shrunk since it was chosen). */
  const chosen = items
    .filter(sellable)
    .map((o) => ({ option: o, quantity: Math.min(qty[o.id] ?? 0, capOf(o)) }))
    .filter((c) => c.quantity >= Math.max(1, c.option.minPerOrder));
  const count = chosen.reduce((sum, c) => sum + c.quantity, 0);
  const currency = items[0]?.currency ?? "ETB";

  // Donation and pay-what-you-want: the amount typed for each ticket (the least, or the suggestion, until typed).
  const flexible = (o: Option) => o.pricing === "DONATION" || o.pricing === "PAY_WHAT_YOU_WANT";
  const amountOf = (o: Option): { minor: number } | { error: true } => {
    const typed = amounts[o.id];
    if (typed === undefined) return { minor: Math.max(o.priceMinor, o.minPriceMinor ?? 0) };
    try {
      const minor = parse(typed, o.currency).amountMinor;
      return minor >= (o.minPriceMinor ?? 0) && minor > 0 ? { minor } : { error: true };
    } catch {
      return { error: true };
    }
  };
  const amountsOk = chosen.every((c) => !flexible(c.option) || !("error" in amountOf(c.option)));
  const choices: TicketChoice[] = chosen.map((c) => {
    const a = flexible(c.option) ? amountOf(c.option) : null;
    return {
      ticketTypeId: c.option.id,
      quantity: c.quantity,
      ...(a && "minor" in a ? { amountMinor: a.minor } : {}),
    };
  });
  const extraChoices: CheckoutExtra[] = count
    ? extras
        .filter((x) => x.state === "ON_SALE" && (extraQty[x.id] ?? 0) > 0)
        .map((x) => ({ extraId: x.id, quantity: Math.min(extraQty[x.id] ?? 0, x.maxPerOrder) }))
    : [];
  const key = JSON.stringify({ choices, promo, retry, accessCode, extraChoices });
  const askable = choices.length > 0 && amountsOk && online && open;

  // The price of what is chosen, from the API. The answer is kept with the question it answers, so a new question
  // shows the skeleton until its own answer arrives.
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  useEffect(() => {
    if (!askable) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      const asked = JSON.parse(key) as {
        choices: TicketChoice[];
        accessCode: string;
        extraChoices: CheckoutExtra[];
      };
      void quoteTickets(language, organizer, event, {
        occurrenceId,
        items: asked.choices,
        promoCode: promo,
        accessCode: asked.accessCode,
        extras: asked.extraChoices,
      })
        .then((r) => {
          if (cancelled) return;
          if (r.ok) setLoaded({ key, quote: r.value });
          else {
            setLoaded({
              key,
              error:
                r.code === "CONFLICT" && r.reason === "PRE_EVENT_SALES_CAP"
                  ? t("events.checkout.paused")
                  : r.code === "SOLD_OUT"
                    ? t("events.checkout.quoteSoldOut")
                    : r.code === "VALIDATION_FAILED" || r.code === "CONFLICT"
                      ? t("events.checkout.quoteLimit")
                      : t("events.checkout.quoteError"),
            });
            // Someone else took tickets: show the list as it is now.
            if (r.code === "SOLD_OUT") router.refresh();
          }
        })
        .catch(() => {
          if (!cancelled) setLoaded({ key, error: t("events.checkout.quoteError") });
        });
    }, QUOTE_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [askable, key, language, organizer, event, occurrenceId, promo, router, t]);
  const answer = loaded?.key === key ? loaded : null;
  const quote = answer && "quote" in answer ? answer.quote : null;
  const quoteError = answer && "error" in answer ? answer.error : null;
  const waiting = askable && !answer;

  const setQuantity = (o: Option, next: number) => {
    const min = Math.max(1, o.minPerOrder);
    const bounded = Math.max(0, Math.min(next, capOf(o)));
    setQty({
      ...qty,
      [o.id]: bounded > 0 && bounded < min ? (next > (qty[o.id] ?? 0) ? min : 0) : bounded,
    });
  };
  /** How many more of any ticket fit in this order. */
  const room = orderMax - count;

  const nameOfExtra = (id?: string) => {
    const x = id ? extras.find((e) => e.id === id) : undefined;
    return x ? (eventText(x.name, language, sourceLanguage) ?? null) : null;
  };
  const nameOfType = (id: string) => {
    const o = items.find((x) => x.id === id);
    return o ? (eventText(o.name, language, sourceLanguage) ?? "") : "";
  };

  // --- details and the order --------------------------------------------------------------------------------
  const [useAccount, setUseAccount] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [challenge, setChallenge] = useState<{ id: string; phone: string } | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<"code" | "order" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  // The problem is above the button that was pressed: bring it into view.
  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView({ block: "nearest" });
  }, [error]);

  const problem = (code?: string, reason?: string) =>
    code === "CONFLICT" && reason === "PRE_EVENT_SALES_CAP"
      ? t("events.checkout.paused")
      : code === "SOLD_OUT"
        ? t("events.checkout.error.soldOut")
        : code === "PAYMENT_UNAVAILABLE"
          ? t("events.checkout.error.payment")
          : code === "RATE_LIMITED"
            ? t("events.checkout.error.rate")
            : code === "UNAUTHENTICATED"
              ? t("events.checkout.error.code")
              : code === "VALIDATION_FAILED"
                ? t("events.checkout.error.form")
                : t("events.checkout.error.generic");

  const sendCode = async () => {
    setBusy("code");
    setError(null);
    const r = await sendGuestCode(language, phone).catch(() => null);
    setBusy(null);
    if (r?.ok) setChallenge({ id: r.value.challengeId, phone: r.value.phone });
    else setError(problem(r?.code, r?.reason));
  };

  const orderHref = (o: EventOrder) => `/${language}/tickets/order/${o.id}`;
  const place = async () => {
    setBusy("order");
    setError(null);
    // A code the price check did not accept is left out (the order would be refused for it).
    const body = {
      occurrenceId,
      items: choices,
      promoCode: quote?.promoStatus === "APPLIED" ? promo : "",
      accessCode,
      extras: extraChoices,
      holders,
      answers,
    };
    const mode = signedInAs ? "me" : "guest";
    const r = await (
      signedInAs
        ? placeMemberOrder(language, organizer, event, body)
        : placeGuestOrder(language, organizer, event, {
            ...body,
            name,
            challengeId: challenge?.id ?? "",
            code,
          })
    ).catch(() => null);
    if (!r?.ok) {
      setBusy(null);
      setError(problem(r?.code, r?.reason));
      if (r?.code === "SOLD_OUT" || r?.reason === "PRE_EVENT_SALES_CAP") router.refresh();
      // A code is used up by an attempt: ask for another.
      if (r?.code === "UNAUTHENTICATED" && !signedInAs) setCode("");
      return;
    }
    const order = r.value;
    if (order.status === "PENDING_PAYMENT") {
      const started = await startOrderPayment(language, mode, order.id).catch(() => null);
      if (started?.ok && started.value.redirectUrl) {
        window.location.assign(started.value.redirectUrl);
        return;
      }
      // The order exists and the tickets are kept: carry on from the order page, which can pay again.
      router.push(`${orderHref(order)}?result=pay-error`);
      return;
    }
    router.push(orderHref(order));
  };

  // --- who each ticket is for, and the organizer's questions ---------------------------------------------------
  const [holderNames, setHolderNames] = useState<Record<string, string>>({});
  const [answerTexts, setAnswerTexts] = useState<Record<string, string>>({});
  /** One entry for each ticket of a type that asks for the name of each person. */
  const units = chosen
    .filter((c) => c.option.requiresAttendeeDetails)
    .flatMap((c) =>
      Array.from({ length: c.quantity }, (_, i) => ({
        typeId: c.option.id,
        unit: i + 1,
        type: eventText(c.option.name, language, sourceLanguage) ?? "",
      })),
    );
  const unitKey = (typeId: string, unit: number) => `${typeId}:${unit}`;
  const orderQuestions = questions.filter((q) => q.scope === "ORDER");
  const ticketQuestions = units.length > 0 ? questions.filter((q) => q.scope === "ATTENDEE") : [];
  const answerKey = (q: Question, typeId?: string, unit?: number) =>
    typeId ? `${q.id}:${typeId}:${unit}` : q.id;
  const formsOk =
    units.every((u) => (holderNames[unitKey(u.typeId, u.unit)] ?? "").trim().length > 0) &&
    orderQuestions.every((q) => !q.required || (answerTexts[answerKey(q)] ?? "").trim() !== "") &&
    ticketQuestions.every(
      (q) =>
        !q.required ||
        units.every((u) => (answerTexts[answerKey(q, u.typeId, u.unit)] ?? "").trim() !== ""),
    );
  const holders: CheckoutHolder[] = units.map((u) => ({
    ticketTypeId: u.typeId,
    unit: u.unit,
    name: (holderNames[unitKey(u.typeId, u.unit)] ?? "").trim(),
  }));
  const answers: CheckoutAnswer[] = [
    ...orderQuestions.map((q) => ({ q, typeId: undefined, unit: undefined })),
    ...ticketQuestions.flatMap((q) => units.map((u) => ({ q, typeId: u.typeId, unit: u.unit }))),
  ].flatMap(({ q, typeId, unit }) => {
    const value = (answerTexts[answerKey(q, typeId, unit)] ?? "").trim();
    if (!value) return [];
    return [
      {
        questionId: q.id,
        ...(typeId ? { ticketTypeId: typeId, unit } : {}),
        ...(q.kind === "CHOICE" ? { choiceKey: value } : { text: value }),
      },
    ];
  });
  const questionField = (q: Question, typeId?: string, unit?: number) => {
    const key = answerKey(q, typeId, unit);
    const id = `q-${key.replace(/[^a-z0-9]/gi, "")}`;
    const label = eventText(q.label, language, sourceLanguage) ?? "";
    return (
      <label key={key} className="flex max-w-md flex-col gap-2">
        <span className="bv-type-label text-fg">{label}</span>
        {q.required ? (
          <span className="bv-type-caption text-fg-muted">{t("events.checkout.required")}</span>
        ) : null}
        {q.kind === "CHOICE" ? (
          <select
            id={id}
            value={answerTexts[key] ?? ""}
            onChange={(e) => setAnswerTexts({ ...answerTexts, [key]: e.target.value })}
            className={inputClass}
          >
            <option value="">{t("events.checkout.choose")}</option>
            {q.choices.map((c) => (
              <option key={c.key} value={c.key}>
                {eventText(c.label, language, sourceLanguage) ?? c.key}
              </option>
            ))}
          </select>
        ) : (
          <input
            id={id}
            value={answerTexts[key] ?? ""}
            maxLength={500}
            onChange={(e) => setAnswerTexts({ ...answerTexts, [key]: e.target.value })}
            className={inputClass}
          />
        )}
      </label>
    );
  };

  const total = quote?.totalMinor ?? 0;
  const free = quote !== null && quote.totalMinor === 0;
  const money_ = (minor: number) => price(minor, quote?.currency ?? currency, language);
  const unavailable = items.length > 0 && !items.some(sellable);
  const unavailableText = !open
    ? t("events.checkout.closed")
    : t(
        `events.checkout.unavailable.${
          items.some((o) => o.state === "NOT_YET")
            ? "NOT_YET"
            : items.every((o) => o.state === "SOLD_OUT")
              ? "SOLD_OUT"
              : items.some((o) => o.state === "ENDED")
                ? "ENDED"
                : "PAUSED"
        }` as "events.checkout.unavailable.PAUSED",
      );

  const guestReady =
    name.trim().length >= 2 && challenge !== null && code.trim().length >= 4 && phone.trim() !== "";
  const canPlace =
    (signedInAs !== null || (!useAccount && guestReady)) &&
    formsOk &&
    quote !== null &&
    busy === null &&
    online;

  const hasExtras = extras.some((x) => x.state === "ON_SALE");
  /** Who is buying is settled and the questions are answered: on to the add-ons. */
  const canContinue =
    (signedInAs !== null || (!useAccount && guestReady)) && formsOk && quote !== null && online;
  const [forMe, setForMe] = useState(false);

  const summary = (
    <div className="flex flex-col gap-1 border-y border-border py-3" aria-live="polite">
      <h3 className="bv-type-body-strong text-fg">{t("events.checkout.yourOrder")}</h3>
      {waiting ? (
        <div
          role="status"
          aria-label={t("events.checkout.pricing")}
          className="flex flex-col gap-2 py-1"
        >
          <div className={`${bar} h-5 w-2/3`} />
          <div className={`${bar} h-5 w-1/2`} />
          <div className={`${bar} h-6 w-full`} />
        </div>
      ) : quote ? (
        <>
          {quote.lines
            .filter((l) => l.type === "TICKET" || l.type === "EXTRA")
            .map((l, i) => (
              <div key={i} className="flex justify-between gap-4">
                <span className="bv-type-body text-fg">
                  {l.quantity} ×{" "}
                  {l.type === "EXTRA"
                    ? (nameOfExtra(l.extraId) ?? l.description)
                    : l.ticketTypeId
                      ? nameOfType(l.ticketTypeId) || l.description
                      : l.description}
                </span>
                <span className="bv-type-body bv-numeric text-fg">
                  {l.totalMinor + l.discountMinor === 0
                    ? t("event.ticket.free")
                    : money_(l.totalMinor + l.discountMinor)}
                </span>
              </div>
            ))}
          {quote.feesMinor > 0 ? (
            <div className="flex justify-between gap-4">
              <span className="bv-type-body text-fg-muted">{t("events.checkout.fee")}</span>
              <span className="bv-type-body bv-numeric text-fg-muted">
                {money_(quote.feesMinor)}
              </span>
            </div>
          ) : null}
          {quote.discountMinor > 0 ? (
            <div className="flex justify-between gap-4">
              <span className="bv-type-body text-fg">
                {quote.promoCode && quote.promoStatus === "APPLIED"
                  ? t("events.checkout.discountCode", { code: quote.promoCode })
                  : t("events.checkout.discount")}
              </span>
              <span className="bv-type-body bv-numeric text-fg">
                −{money_(quote.discountMinor)}
              </span>
            </div>
          ) : null}
          <div className="mt-1 flex items-baseline justify-between gap-4 border-t border-border pt-2">
            <span className="bv-type-body-strong text-fg">{t("events.checkout.total")}</span>
            <span className="bv-type-title2 bv-numeric text-fg">
              {total === 0 ? t("event.ticket.free") : money_(total)}
            </span>
          </div>
          <p className="bv-type-caption text-fg-muted">
            {[
              total > 0 ? t("events.checkout.allIn") : null,
              quote.taxMinor > 0 ? t("events.checkout.tax", { tax: money_(quote.taxMinor) }) : null,
              quote.feesMinor > 0 ? t("events.checkout.feeNote") : null,
            ]
              .filter(Boolean)
              .join(" ")}
          </p>
        </>
      ) : null}
    </div>
  );

  const payBlock = (
    <>
      {!free ? <p className="bv-type-body text-fg-muted">{t("events.checkout.hold")}</p> : null}
      <p className="bv-type-caption text-fg-muted">
        {t("events.checkout.terms", { refund: refundText })}
      </p>
      {signedInAs || !useAccount ? (
        <button
          type="button"
          className={`${primaryClass} self-start`}
          disabled={!canPlace}
          onClick={() => void place()}
        >
          {busy === "order"
            ? t("events.checkout.working")
            : free
              ? t("events.checkout.payFree")
              : t("events.checkout.pay", { amount: money_(total) })}
        </button>
      ) : null}
    </>
  );

  return (
    <section
      id="tickets"
      aria-labelledby="tickets-title"
      className="flex scroll-mt-4 flex-col gap-3"
    >
      <h2 id="tickets-title" className="bv-type-title2 text-fg">
        {t("event.tickets")}
      </h2>
      {showDate ? (
        <p className="bv-type-label text-fg-muted">
          {t("event.tickets.for", { date: eventStartText(startsAt, zone, language) })}
        </p>
      ) : null}
      {signedInAs && guestOrderCount > 0 ? (
        <ClaimGuestOrders language={language} intro={t("events.claim.banner")} />
      ) : null}
      {unavailable ? <Notice tone="info">{unavailableText}</Notice> : null}
      {salesPaused && open ? <Notice tone="warning">{t("events.checkout.paused")}</Notice> : null}

      {step === "pick" ? (
        <ul className="divide-y divide-border border-y border-border">
          {items.map((x) => {
            const label = eventText(x.name, language, sourceLanguage) ?? "";
            const description = eventText(x.description, language, sourceLanguage);
            const phase = x.phaseName ? eventText(x.phaseName, language, sourceLanguage) : null;
            const inAll = allIn[x.id];
            const cost =
              x.pricing === "FREE"
                ? t("event.ticket.free")
                : x.pricing === "PAID"
                  ? price(inAll?.totalMinor ?? x.priceMinor, x.currency, language)
                  : t(x.pricing === "DONATION" ? "event.ticket.donation" : "event.ticket.pwyw", {
                      price: price(x.minPriceMinor ?? 0, x.currency, language),
                    });
            const status =
              x.state === "SOLD_OUT"
                ? t("event.ticket.soldOut")
                : x.state === "ENDED"
                  ? t("event.ticket.ended")
                  : x.state === "PAUSED"
                    ? t("event.ticket.paused")
                    : x.state === "NOT_YET"
                      ? x.salesStartAt
                        ? t("event.ticket.notYet", {
                            time: eventStartText(x.salesStartAt, zone, language),
                          })
                        : t("event.ticket.notYetPlain")
                      : x.left !== undefined && x.left <= 10
                        ? t("event.ticket.left", { count: x.left })
                        : null;
            const can = sellable(x);
            const dim = !can;
            const q = Math.min(qty[x.id] ?? 0, capOf(x));
            const min = Math.max(1, x.minPerOrder);
            const full = q >= capOf(x) || room < (q === 0 ? min : 1);
            const amount = amountOf(x);
            return (
              <li key={x.id} className="flex flex-col gap-2 py-4">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <span
                      id={`tt-${x.id}`}
                      className={`bv-type-body font-semibold ${dim ? "text-fg-muted" : "text-fg"}`}
                    >
                      {label}
                    </span>
                    <span
                      className={`bv-type-body bv-numeric font-semibold ${dim ? "text-fg-muted" : "text-fg"}`}
                    >
                      {cost}
                    </span>
                    {inAll && inAll.feesMinor > 0 && x.pricing === "PAID" ? (
                      <span className="bv-type-caption text-fg-muted">
                        {t("events.checkout.incFee", {
                          fee: price(inAll.feesMinor, x.currency, language),
                        })}
                      </span>
                    ) : null}
                    {phase ? <span className="bv-type-label text-fg-muted">{phase}</span> : null}
                    {description ? (
                      <span className="bv-type-label max-w-prose text-fg-muted">{description}</span>
                    ) : null}
                    <span className="bv-type-caption text-fg-muted">
                      {[
                        x.unlocked ? t("events.checkout.code.unlocked") : null,
                        status,
                        x.admissionsPerUnit > 1
                          ? t("event.ticket.admits", { count: x.admissionsPerUnit })
                          : null,
                        can && x.maxPerOrder > 1
                          ? t("event.ticket.upTo", { count: x.maxPerOrder })
                          : null,
                        can && x.minPerOrder > 1
                          ? t("events.checkout.minOrder", { count: x.minPerOrder })
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </div>
                  {can ? (
                    <div
                      role="group"
                      aria-label={t("events.checkout.stepper", { name: label })}
                      className="flex shrink-0 items-center"
                    >
                      <button
                        type="button"
                        aria-label={t("events.checkout.fewer", { name: label })}
                        disabled={q === 0}
                        onClick={() => setQuantity(x, q <= min ? 0 : q - 1)}
                        className="bv-type-title2 inline-flex size-12 items-center justify-center rounded-lg border border-border-strong text-fg hover:bg-surface focus-visible:outline-2 focus-visible:outline-focus disabled:border-border disabled:text-fg-subtle"
                      >
                        <span aria-hidden="true">−</span>
                      </button>
                      <output
                        aria-live="polite"
                        className="bv-type-body-strong bv-numeric w-10 text-center text-fg"
                      >
                        {q}
                      </output>
                      <button
                        type="button"
                        aria-label={t("events.checkout.more", { name: label })}
                        disabled={full}
                        onClick={() => setQuantity(x, q === 0 ? min : q + 1)}
                        className="bv-type-title2 inline-flex size-12 items-center justify-center rounded-lg border border-border-strong text-fg hover:bg-surface focus-visible:outline-2 focus-visible:outline-focus disabled:border-border disabled:text-fg-subtle"
                      >
                        <span aria-hidden="true">+</span>
                      </button>
                    </div>
                  ) : null}
                </div>
                {can && q > 0 && flexible(x) ? (
                  <label className="flex max-w-xs flex-col gap-1">
                    <span className="bv-type-label text-fg">{t("events.checkout.amount")}</span>
                    <input
                      value={
                        amounts[x.id] ??
                        toPlainAmount(
                          money(Math.max(x.priceMinor, x.minPriceMinor ?? 0), x.currency),
                        )
                      }
                      onChange={(e) => setAmounts({ ...amounts, [x.id]: e.target.value })}
                      inputMode="decimal"
                      aria-invalid={"error" in amount}
                      aria-describedby={`amt-${x.id}`}
                      className={inputClass}
                    />
                    <span
                      id={`amt-${x.id}`}
                      className={`bv-type-caption ${"error" in amount ? "text-danger" : "text-fg-muted"}`}
                    >
                      {"error" in amount
                        ? t("events.checkout.amountInvalid", {
                            min: price(x.minPriceMinor ?? 1, x.currency, language),
                          })
                        : t("events.checkout.amountHint", {
                            min: price(x.minPriceMinor ?? 0, x.currency, language),
                          })}
                    </span>
                  </label>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}

      {step === "pick" && open ? (
        codeOpen ? (
          <div className="flex max-w-md flex-col gap-2">
            <label className="flex flex-col gap-1">
              <span className="bv-type-label text-fg">{t("events.checkout.code.label")}</span>
              <span className="flex gap-2">
                <input
                  value={codeText}
                  onChange={(e) => setCodeText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void applyCode();
                    }
                  }}
                  maxLength={40}
                  autoCapitalize="characters"
                  autoComplete="off"
                  spellCheck={false}
                  className={inputClass}
                />
                <button
                  type="button"
                  className={secondaryClass}
                  disabled={codeBusy || codeText.trim() === "" || !online}
                  onClick={() => void applyCode()}
                >
                  {t("events.checkout.code.apply")}
                </button>
              </span>
            </label>
            {codeNote ? (
              <p
                role="status"
                className={`bv-type-caption ${
                  codeNote === "ACCESS" ||
                  (codeNote === "PROMO" && (quote?.promoStatus === "APPLIED" || count === 0))
                    ? "text-fg"
                    : "text-danger"
                }`}
              >
                {codeNote === "PROMO"
                  ? count === 0
                    ? t("events.checkout.code.PENDING")
                    : quote?.promoStatus
                      ? t(
                          `events.checkout.promo.${quote.promoStatus}` as "events.checkout.promo.APPLIED",
                        )
                      : ""
                  : t(`events.checkout.code.${codeNote}` as "events.checkout.code.ACCESS")}
              </p>
            ) : null}
          </div>
        ) : (
          <button
            type="button"
            className={`${quietClass} self-start`}
            onClick={() => setCodeOpen(true)}
          >
            {t("events.checkout.code.open")}
          </button>
        )
      ) : null}

      {open && !unavailable && step === "pick" && count === 0 ? (
        <p className="bv-type-body text-fg-muted">{t("events.checkout.pickTickets")}</p>
      ) : null}

      {!online && count > 0 ? <Notice tone="warning">{t("events.checkout.offline")}</Notice> : null}
      {quoteError && online ? (
        <Notice tone="danger" alert>
          <span>{quoteError}</span>
          <button type="button" className={secondaryClass} onClick={() => setRetry(retry + 1)}>
            {t("events.checkout.retry")}
          </button>
        </Notice>
      ) : null}

      {step === "pick" && count > 0 && open ? summary : null}

      {step === "pick" && count > 0 && open ? (
        <>
          <div className="bv-pick-bar sticky bottom-0 z-10 -mx-4 flex items-center justify-between gap-4 border-t border-border bg-background px-4 py-3 sm:mx-0 sm:px-0">
            <span className="bv-type-body-strong bv-numeric min-w-0 text-fg">
              {t("events.checkout.count", { count })}
              {quote ? ` · ${total === 0 ? t("event.ticket.free") : money_(total)}` : ""}
            </span>
            <button
              type="button"
              className={primaryClass}
              disabled={!quote || waiting || !online}
              onClick={() => setStep("details")}
            >
              {t("events.checkout.continue")}
            </button>
          </div>
        </>
      ) : null}

      {step === "details" && count > 0 ? (
        <div className="flex flex-col gap-4">
          <button type="button" className={quietClass} onClick={() => setStep("pick")}>
            {t("events.checkout.change")}
          </button>
          {summary}
          <h3 className="bv-type-title2 text-fg">{t("events.checkout.details")}</h3>

          <div ref={errorRef} className="scroll-mt-24">
            {error ? (
              <Notice tone="danger" alert>
                {error}
              </Notice>
            ) : null}
          </div>

          {signedInAs ? (
            <p className="bv-type-body text-fg">
              {t("events.checkout.signedInAs", { who: signedInAs })}
            </p>
          ) : useAccount ? (
            <>
              <PhoneSignIn language={language} />
              <button type="button" className={quietClass} onClick={() => setUseAccount(false)}>
                {t("events.checkout.noAccount")}
              </button>
            </>
          ) : (
            <div className="flex max-w-md flex-col gap-3">
              <p className="bv-type-body text-fg-muted">{t("events.checkout.guest.intro")}</p>
              <label className="flex flex-col gap-2">
                <span className="bv-type-label text-fg">{t("events.checkout.name")}</span>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  autoComplete="name"
                  maxLength={100}
                  className={inputClass}
                />
              </label>
              {challenge ? (
                <>
                  <p className="bv-type-body text-fg">
                    {challenge.phone}{" "}
                    <button
                      type="button"
                      className={quietClass}
                      onClick={() => {
                        setChallenge(null);
                        setCode("");
                      }}
                    >
                      {t("events.checkout.otherNumber")}
                    </button>
                  </p>
                  <label className="flex flex-col gap-2">
                    <span className="bv-type-label text-fg">
                      {t("events.checkout.code", { phone: challenge.phone })}
                    </span>
                    <input
                      value={code}
                      onChange={(e) => setCode(e.target.value)}
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      className={inputClass}
                    />
                  </label>
                  <button
                    type="button"
                    className={quietClass}
                    disabled={busy !== null}
                    onClick={() => void sendCode()}
                  >
                    {t("events.checkout.resend")}
                  </button>
                </>
              ) : (
                <>
                  <label className="flex flex-col gap-2">
                    <span className="bv-type-label text-fg">{t("events.checkout.phone")}</span>
                    <input
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      inputMode="tel"
                      autoComplete="tel"
                      placeholder="09…"
                      className={inputClass}
                    />
                  </label>
                  <button
                    type="button"
                    className={secondaryClass}
                    disabled={busy !== null || phone.trim().length < 9 || !online}
                    onClick={() => void sendCode()}
                  >
                    {t("events.checkout.sendCode")}
                  </button>
                </>
              )}
              <button type="button" className={quietClass} onClick={() => setUseAccount(true)}>
                {t("events.checkout.haveAccount")}
              </button>
            </div>
          )}

          {units.length > 0 || orderQuestions.length > 0 ? (
            <fieldset className="flex flex-col gap-4">
              <legend className="bv-type-title2 mb-1 text-fg">
                {t("events.checkout.questions")}
              </legend>
              {orderQuestions.map((q) => questionField(q))}
              {units.map((u, i) => (
                <div
                  key={unitKey(u.typeId, u.unit)}
                  className="flex flex-col gap-3 border-t border-border pt-3"
                >
                  <p className="bv-type-body-strong text-fg">
                    {t("events.checkout.forTicket", { n: i + 1, name: u.type })}
                  </p>
                  <label className="flex max-w-md flex-col gap-2">
                    <span className="bv-type-label text-fg">{t("events.checkout.holderName")}</span>
                    <input
                      value={holderNames[unitKey(u.typeId, u.unit)] ?? ""}
                      maxLength={120}
                      autoComplete={i === 0 ? "name" : "off"}
                      onChange={(e) =>
                        setHolderNames({
                          ...holderNames,
                          [unitKey(u.typeId, u.unit)]: e.target.value,
                        })
                      }
                      className={inputClass}
                    />
                  </label>
                  {i === 0 && (signedInAs || name.trim()) ? (
                    <label className="flex min-h-12 items-center gap-3">
                      <input
                        type="checkbox"
                        checked={forMe}
                        onChange={(e) => {
                          setForMe(e.target.checked);
                          setHolderNames({
                            ...holderNames,
                            [unitKey(u.typeId, u.unit)]: e.target.checked
                              ? (signedInAs ?? name).trim()
                              : "",
                          });
                        }}
                        className="size-5 accent-primary"
                      />
                      <span className="bv-type-body text-fg">
                        {t("events.checkout.holderSame")}
                      </span>
                    </label>
                  ) : null}
                  {ticketQuestions.map((q) => questionField(q, u.typeId, u.unit))}
                </div>
              ))}
            </fieldset>
          ) : null}

          {hasExtras ? (
            signedInAs || !useAccount ? (
              <button
                type="button"
                className={`${primaryClass} self-start`}
                disabled={!canContinue}
                onClick={() => setStep("extras")}
              >
                {t("events.checkout.continue")}
              </button>
            ) : null
          ) : (
            payBlock
          )}
        </div>
      ) : null}

      {step === "extras" && count > 0 ? (
        <div className="flex flex-col gap-4">
          <button type="button" className={quietClass} onClick={() => setStep("details")}>
            {t("events.checkout.back")}
          </button>
          <div ref={errorRef} className="scroll-mt-24">
            {error ? (
              <Notice tone="danger" alert>
                {error}
              </Notice>
            ) : null}
          </div>
          {count > 0 ? (
            <section aria-labelledby="extras-title" className="flex flex-col gap-2">
              <h3 id="extras-title" className="bv-type-title2 text-fg">
                {t("events.checkout.extras.title")}
              </h3>
              <p className="bv-type-caption text-fg-muted">{t("events.checkout.extras.hint")}</p>
              <ul className="divide-y divide-border border-y border-border">
                {extras.map((x) => {
                  const label = eventText(x.name, language, sourceLanguage) ?? "";
                  const description = eventText(x.description, language, sourceLanguage);
                  const note = eventText(x.pickupNote, language, sourceLanguage);
                  const soldOut = x.state === "SOLD_OUT";
                  const q = Math.min(extraQty[x.id] ?? 0, x.maxPerOrder);
                  return (
                    <li key={x.id} className="flex items-start justify-between gap-4 py-4">
                      <div className="flex min-w-0 flex-1 flex-col gap-1">
                        <span
                          className={`bv-type-body font-semibold ${soldOut ? "text-fg-muted" : "text-fg"}`}
                        >
                          {label}
                        </span>
                        <span
                          className={`bv-type-body bv-numeric font-semibold ${soldOut ? "text-fg-muted" : "text-fg"}`}
                        >
                          {x.priceMinor === 0
                            ? t("event.ticket.free")
                            : price(x.priceMinor, x.currency, language)}
                        </span>
                        {description ? (
                          <span className="bv-type-label max-w-prose text-fg-muted">
                            {description}
                          </span>
                        ) : null}
                        <span className="bv-type-caption text-fg-muted">
                          {[
                            soldOut
                              ? t("event.ticket.soldOut")
                              : x.left !== undefined && x.left <= 10
                                ? t("event.ticket.left", { count: x.left })
                                : null,
                            note ? t("events.checkout.extras.pickup", { where: note }) : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </div>
                      {!soldOut ? (
                        <div
                          role="group"
                          aria-label={t("events.checkout.stepper", { name: label })}
                          className="flex shrink-0 items-center"
                        >
                          <button
                            type="button"
                            aria-label={t("events.checkout.fewer", { name: label })}
                            disabled={q === 0}
                            onClick={() => setExtraQty({ ...extraQty, [x.id]: q - 1 })}
                            className="bv-type-title2 inline-flex size-12 items-center justify-center rounded-lg border border-border-strong text-fg hover:bg-surface focus-visible:outline-2 focus-visible:outline-focus disabled:border-border disabled:text-fg-subtle"
                          >
                            <span aria-hidden="true">−</span>
                          </button>
                          <output
                            aria-live="polite"
                            className="bv-type-body-strong bv-numeric w-10 text-center text-fg"
                          >
                            {q}
                          </output>
                          <button
                            type="button"
                            aria-label={t("events.checkout.more", { name: label })}
                            disabled={q >= x.maxPerOrder}
                            onClick={() => setExtraQty({ ...extraQty, [x.id]: q + 1 })}
                            className="bv-type-title2 inline-flex size-12 items-center justify-center rounded-lg border border-border-strong text-fg hover:bg-surface focus-visible:outline-2 focus-visible:outline-focus disabled:border-border disabled:text-fg-subtle"
                          >
                            <span aria-hidden="true">+</span>
                          </button>
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}
          {summary}
          {payBlock}
        </div>
      ) : null}
      {showDate ? (
        <p className="bv-type-label text-fg-muted">
          {t("event.tickets.for", { date: eventStartText(startsAt, zone, language) })}
        </p>
      ) : null}
      {signedInAs && guestOrderCount > 0 ? (
        <ClaimGuestOrders language={language} intro={t("events.claim.banner")} />
      ) : null}
      {unavailable ? <Notice tone="info">{unavailableText}</Notice> : null}
      {salesPaused && open ? <Notice tone="warning">{t("events.checkout.paused")}</Notice> : null}

      {step === "pick" ? (
        <ul className="divide-y divide-border border-y border-border">
          {items.map((x) => {
            const label = eventText(x.name, language, sourceLanguage) ?? "";
            const description = eventText(x.description, language, sourceLanguage);
            const phase = x.phaseName ? eventText(x.phaseName, language, sourceLanguage) : null;
            const inAll = allIn[x.id];
            const cost =
              x.pricing === "FREE"
                ? t("event.ticket.free")
                : x.pricing === "PAID"
                  ? price(inAll?.totalMinor ?? x.priceMinor, x.currency, language)
                  : t(x.pricing === "DONATION" ? "event.ticket.donation" : "event.ticket.pwyw", {
                      price: price(x.minPriceMinor ?? 0, x.currency, language),
                    });
            const status =
              x.state === "SOLD_OUT"
                ? t("event.ticket.soldOut")
                : x.state === "ENDED"
                  ? t("event.ticket.ended")
                  : x.state === "PAUSED"
                    ? t("event.ticket.paused")
                    : x.state === "NOT_YET"
                      ? x.salesStartAt
                        ? t("event.ticket.notYet", {
                            time: eventStartText(x.salesStartAt, zone, language),
                          })
                        : t("event.ticket.notYetPlain")
                      : x.left !== undefined && x.left <= 10
                        ? t("event.ticket.left", { count: x.left })
                        : null;
            const can = sellable(x);
            const dim = !can;
            const q = Math.min(qty[x.id] ?? 0, capOf(x));
            const min = Math.max(1, x.minPerOrder);
            const full = q >= capOf(x) || room < (q === 0 ? min : 1);
            const amount = amountOf(x);
            return (
              <li key={x.id} className="flex flex-col gap-2 py-4">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <span
                      id={`tt-${x.id}`}
                      className={`bv-type-body font-semibold ${dim ? "text-fg-muted" : "text-fg"}`}
                    >
                      {label}
                    </span>
                    <span
                      className={`bv-type-body bv-numeric font-semibold ${dim ? "text-fg-muted" : "text-fg"}`}
                    >
                      {cost}
                    </span>
                    {inAll && inAll.feesMinor > 0 && x.pricing === "PAID" ? (
                      <span className="bv-type-caption text-fg-muted">
                        {t("events.checkout.incFee", {
                          fee: price(inAll.feesMinor, x.currency, language),
                        })}
                      </span>
                    ) : null}
                    {phase ? <span className="bv-type-label text-fg-muted">{phase}</span> : null}
                    {description ? (
                      <span className="bv-type-label max-w-prose text-fg-muted">{description}</span>
                    ) : null}
                    <span className="bv-type-caption text-fg-muted">
                      {[
                        x.unlocked ? t("events.checkout.code.unlocked") : null,
                        status,
                        x.admissionsPerUnit > 1
                          ? t("event.ticket.admits", { count: x.admissionsPerUnit })
                          : null,
                        can && x.maxPerOrder > 1
                          ? t("event.ticket.upTo", { count: x.maxPerOrder })
                          : null,
                        can && x.minPerOrder > 1
                          ? t("events.checkout.minOrder", { count: x.minPerOrder })
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </div>
                  {can ? (
                    <div
                      role="group"
                      aria-label={t("events.checkout.stepper", { name: label })}
                      className="flex shrink-0 items-center"
                    >
                      <button
                        type="button"
                        aria-label={t("events.checkout.fewer", { name: label })}
                        disabled={q === 0}
                        onClick={() => setQuantity(x, q <= min ? 0 : q - 1)}
                        className="bv-type-title2 inline-flex size-12 items-center justify-center rounded-lg border border-border-strong text-fg hover:bg-surface focus-visible:outline-2 focus-visible:outline-focus disabled:border-border disabled:text-fg-subtle"
                      >
                        <span aria-hidden="true">−</span>
                      </button>
                      <output
                        aria-live="polite"
                        className="bv-type-body-strong bv-numeric w-10 text-center text-fg"
                      >
                        {q}
                      </output>
                      <button
                        type="button"
                        aria-label={t("events.checkout.more", { name: label })}
                        disabled={full}
                        onClick={() => setQuantity(x, q === 0 ? min : q + 1)}
                        className="bv-type-title2 inline-flex size-12 items-center justify-center rounded-lg border border-border-strong text-fg hover:bg-surface focus-visible:outline-2 focus-visible:outline-focus disabled:border-border disabled:text-fg-subtle"
                      >
                        <span aria-hidden="true">+</span>
                      </button>
                    </div>
                  ) : null}
                </div>
                {can && q > 0 && flexible(x) ? (
                  <label className="flex max-w-xs flex-col gap-1">
                    <span className="bv-type-label text-fg">{t("events.checkout.amount")}</span>
                    <input
                      value={
                        amounts[x.id] ??
                        toPlainAmount(
                          money(Math.max(x.priceMinor, x.minPriceMinor ?? 0), x.currency),
                        )
                      }
                      onChange={(e) => setAmounts({ ...amounts, [x.id]: e.target.value })}
                      inputMode="decimal"
                      aria-invalid={"error" in amount}
                      aria-describedby={`amt-${x.id}`}
                      className={inputClass}
                    />
                    <span
                      id={`amt-${x.id}`}
                      className={`bv-type-caption ${"error" in amount ? "text-danger" : "text-fg-muted"}`}
                    >
                      {"error" in amount
                        ? t("events.checkout.amountInvalid", {
                            min: price(x.minPriceMinor ?? 1, x.currency, language),
                          })
                        : t("events.checkout.amountHint", {
                            min: price(x.minPriceMinor ?? 0, x.currency, language),
                          })}
                    </span>
                  </label>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}

      {step === "pick" && open ? (
        codeOpen ? (
          <div className="flex max-w-md flex-col gap-2">
            <label className="flex flex-col gap-1">
              <span className="bv-type-label text-fg">{t("events.checkout.code.label")}</span>
              <span className="flex gap-2">
                <input
                  value={codeText}
                  onChange={(e) => setCodeText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void applyCode();
                    }
                  }}
                  maxLength={40}
                  autoCapitalize="characters"
                  autoComplete="off"
                  spellCheck={false}
                  className={inputClass}
                />
                <button
                  type="button"
                  className={secondaryClass}
                  disabled={codeBusy || codeText.trim() === "" || !online}
                  onClick={() => void applyCode()}
                >
                  {t("events.checkout.code.apply")}
                </button>
              </span>
            </label>
            {codeNote ? (
              <p
                role="status"
                className={`bv-type-caption ${
                  codeNote === "ACCESS" ||
                  (codeNote === "PROMO" && (quote?.promoStatus === "APPLIED" || count === 0))
                    ? "text-fg"
                    : "text-danger"
                }`}
              >
                {codeNote === "PROMO"
                  ? count === 0
                    ? t("events.checkout.code.PENDING")
                    : quote?.promoStatus
                      ? t(
                          `events.checkout.promo.${quote.promoStatus}` as "events.checkout.promo.APPLIED",
                        )
                      : ""
                  : t(`events.checkout.code.${codeNote}` as "events.checkout.code.ACCESS")}
              </p>
            ) : null}
          </div>
        ) : (
          <button
            type="button"
            className={`${quietClass} self-start`}
            onClick={() => setCodeOpen(true)}
          >
            {t("events.checkout.code.open")}
          </button>
        )
      ) : null}

      {open && !unavailable && step === "pick" && count === 0 ? (
        <p className="bv-type-body text-fg-muted">{t("events.checkout.pickTickets")}</p>
      ) : null}

      {!online && count > 0 ? <Notice tone="warning">{t("events.checkout.offline")}</Notice> : null}
      {quoteError && online ? (
        <Notice tone="danger" alert>
          <span>{quoteError}</span>
          <button type="button" className={secondaryClass} onClick={() => setRetry(retry + 1)}>
            {t("events.checkout.retry")}
          </button>
        </Notice>
      ) : null}

      {step === "pick" && count > 0 && open ? summary : null}

      {step === "pick" && count > 0 && open ? (
        <>
          <div className="bv-pick-bar sticky bottom-0 z-10 -mx-4 flex items-center justify-between gap-4 border-t border-border bg-background px-4 py-3 sm:mx-0 sm:px-0">
            <span className="bv-type-body-strong bv-numeric min-w-0 text-fg">
              {t("events.checkout.count", { count })}
              {quote ? ` · ${total === 0 ? t("event.ticket.free") : money_(total)}` : ""}
            </span>
            <button
              type="button"
              className={primaryClass}
              disabled={!quote || waiting || !online}
              onClick={() => setStep("details")}
            >
              {t("events.checkout.continue")}
            </button>
          </div>
        </>
      ) : null}

      {step === "details" && count > 0 ? (
        <div className="flex flex-col gap-4">
          <button type="button" className={quietClass} onClick={() => setStep("pick")}>
            {t("events.checkout.change")}
          </button>
          {summary}
          <h3 className="bv-type-title2 text-fg">{t("events.checkout.details")}</h3>

          <div ref={errorRef} className="scroll-mt-24">
            {error ? (
              <Notice tone="danger" alert>
                {error}
              </Notice>
            ) : null}
          </div>

          {signedInAs ? (
            <p className="bv-type-body text-fg">
              {t("events.checkout.signedInAs", { who: signedInAs })}
            </p>
          ) : useAccount ? (
            <>
              <PhoneSignIn language={language} />
              <button type="button" className={quietClass} onClick={() => setUseAccount(false)}>
                {t("events.checkout.noAccount")}
              </button>
            </>
          ) : (
            <div className="flex max-w-md flex-col gap-3">
              <p className="bv-type-body text-fg-muted">{t("events.checkout.guest.intro")}</p>
              <label className="flex flex-col gap-2">
                <span className="bv-type-label text-fg">{t("events.checkout.name")}</span>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  autoComplete="name"
                  maxLength={100}
                  className={inputClass}
                />
              </label>
              {challenge ? (
                <>
                  <p className="bv-type-body text-fg">
                    {challenge.phone}{" "}
                    <button
                      type="button"
                      className={quietClass}
                      onClick={() => {
                        setChallenge(null);
                        setCode("");
                      }}
                    >
                      {t("events.checkout.otherNumber")}
                    </button>
                  </p>
                  <label className="flex flex-col gap-2">
                    <span className="bv-type-label text-fg">
                      {t("events.checkout.code", { phone: challenge.phone })}
                    </span>
                    <input
                      value={code}
                      onChange={(e) => setCode(e.target.value)}
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      className={inputClass}
                    />
                  </label>
                  <button
                    type="button"
                    className={quietClass}
                    disabled={busy !== null}
                    onClick={() => void sendCode()}
                  >
                    {t("events.checkout.resend")}
                  </button>
                </>
              ) : (
                <>
                  <label className="flex flex-col gap-2">
                    <span className="bv-type-label text-fg">{t("events.checkout.phone")}</span>
                    <input
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      inputMode="tel"
                      autoComplete="tel"
                      placeholder="09…"
                      className={inputClass}
                    />
                  </label>
                  <button
                    type="button"
                    className={secondaryClass}
                    disabled={busy !== null || phone.trim().length < 9 || !online}
                    onClick={() => void sendCode()}
                  >
                    {t("events.checkout.sendCode")}
                  </button>
                </>
              )}
              <button type="button" className={quietClass} onClick={() => setUseAccount(true)}>
                {t("events.checkout.haveAccount")}
              </button>
            </div>
          )}

          {units.length > 0 || orderQuestions.length > 0 ? (
            <fieldset className="flex flex-col gap-4">
              <legend className="bv-type-title2 mb-1 text-fg">
                {t("events.checkout.questions")}
              </legend>
              {orderQuestions.map((q) => questionField(q))}
              {units.map((u, i) => (
                <div
                  key={unitKey(u.typeId, u.unit)}
                  className="flex flex-col gap-3 border-t border-border pt-3"
                >
                  <p className="bv-type-body-strong text-fg">
                    {t("events.checkout.forTicket", { n: i + 1, name: u.type })}
                  </p>
                  <label className="flex max-w-md flex-col gap-2">
                    <span className="bv-type-label text-fg">{t("events.checkout.holderName")}</span>
                    <input
                      value={holderNames[unitKey(u.typeId, u.unit)] ?? ""}
                      maxLength={120}
                      autoComplete={i === 0 ? "name" : "off"}
                      onChange={(e) =>
                        setHolderNames({
                          ...holderNames,
                          [unitKey(u.typeId, u.unit)]: e.target.value,
                        })
                      }
                      className={inputClass}
                    />
                  </label>
                  {i === 0 && (signedInAs || name.trim()) ? (
                    <button
                      type="button"
                      className={`${quietClass} self-start`}
                      onClick={() =>
                        setHolderNames({
                          ...holderNames,
                          [unitKey(u.typeId, u.unit)]: (signedInAs ?? name).trim(),
                        })
                      }
                    >
                      {t("events.checkout.holderSame")}
                    </button>
                  ) : null}
                  {ticketQuestions.map((q) => questionField(q, u.typeId, u.unit))}
                </div>
              ))}
            </fieldset>
          ) : null}

          {!free ? <p className="bv-type-body text-fg-muted">{t("events.checkout.hold")}</p> : null}
          <p className="bv-type-caption text-fg-muted">
            {t("events.checkout.terms", { refund: refundText })}
          </p>
          {signedInAs || !useAccount ? (
            <button
              type="button"
              className={`${primaryClass} self-start`}
              disabled={!canPlace}
              onClick={() => void place()}
            >
              {busy === "order"
                ? t("events.checkout.working")
                : free
                  ? t("events.checkout.payFree")
                  : t("events.checkout.pay", { amount: money_(total) })}
            </button>
          ) : null}
        </div>
      ) : null}
      {showDate ? (
        <p className="bv-type-caption text-fg-muted">{t("event.tickets.pickDate")}</p>
      ) : null}
    </section>
  );
}
