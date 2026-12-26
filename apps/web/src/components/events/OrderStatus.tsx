"use client";

import { createTranslator, type Language } from "@beavent/i18n";
import { eventStartText, price } from "@beavent/venue";
import { eventText } from "@/lib/event-text";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { PhoneSignIn } from "@/components/customer/PhoneSignIn";
import { ClaimGuestOrders } from "@/components/events/ClaimGuestOrders";
import {
  Notice,
  primaryClass,
  quietClass,
  quietDangerClass,
  secondaryClass,
  useOnline,
} from "@/components/events/ui";
import {
  cancelOrder,
  checkOrderPayment,
  startOrderPayment,
  type EventOrder,
  type OrderMode,
} from "@/lib/events/actions";

/** How often and how long the page asks while the provider has not said yet (a payment can take a minute). */
const EVERY_MS = 3000;
const GIVE_UP_AFTER = 40;

/** "14:32" for the time left of the reservation. */
function clock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/**
 * A ticket order (E-10 and the payment states): pending payment with the countdown of the reservation, confirmed,
 * expired, cancelled; pay, check again, or let go of an unpaid order. Everything shown comes from Beavent's answer,
 * never from the provider's redirect (`outcome` only decides whether to look now).
 */
export function OrderStatus({
  language,
  initial,
  mode,
  outcome,
  signedIn,
  eventCancelled = false,
}: {
  language: Language;
  initial: EventOrder;
  mode: OrderMode;
  outcome: "success" | "cancel" | "error" | "pay-error" | "pending";
  signedIn: boolean;
  /** The event was cancelled since the order was placed: the page says so instead of "you're going". */
  eventCancelled?: boolean;
}) {
  const t = useMemo(() => createTranslator(language), [language]);
  const online = useOnline();
  const [order, setOrder] = useState(initial);
  const [asking, setAsking] = useState(
    outcome === "success" && initial.status === "PENDING_PAYMENT",
  );
  const [gaveUp, setGaveUp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [error, setError] = useState<string | null>(
    outcome === "pay-error" ? t("events.checkout.error.paymentStart") : null,
  );
  const [openSignIn, setOpenSignIn] = useState(false);
  // Once the orders are claimed the page is the account's, and the guest section (with its own answer) is gone.
  const [claimedCount, setClaimedCount] = useState<number | null>(null);
  const tries = useRef(0);

  const ask = useCallback(async () => {
    const r = await checkOrderPayment(language, mode, initial.id).catch(() => null);
    if (r?.ok) setOrder(r.value);
    return r?.ok ? r.value : null;
  }, [language, mode, initial.id]);

  // A redirect that said "cancel" or "error" is not proof either: look once, so a decline reads as one.
  useEffect(() => {
    if (outcome === "success" || initial.status !== "PENDING_PAYMENT") return;
    const timer = setTimeout(() => void ask(), 0);
    return () => clearTimeout(timer);
  }, [outcome, initial.status, ask]);

  const pending = order.status === "PENDING_PAYMENT";
  const expiresAt = pending ? (order.payment?.expiresAt ?? order.expiresAt) : undefined;
  // The countdown. `now` is unknown until the page is in the browser (the server and the browser would disagree on it
  // and on the text), then ticks once a second while the order waits.
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    if (!pending) return;
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, 1000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [pending]);
  const left = expiresAt && now !== null ? Date.parse(expiresAt) - now : null;
  const timeUp = pending && left !== null && left <= 0;

  // Asking: while the provider has not said yet, and once the reservation runs out (the sweep closes it within 30 s).
  const looking = (asking || timeUp) && pending && online;
  useEffect(() => {
    if (!looking) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const loop = async () => {
      const next = await ask();
      if (stopped) return;
      tries.current += 1;
      const waiting =
        next?.status === "PENDING_PAYMENT" && next.payment?.state === "AWAITING_PAYMENT";
      if (!waiting) setAsking(false);
      else if (tries.current >= GIVE_UP_AFTER) {
        setAsking(false);
        setGaveUp(true);
      } else timer = setTimeout(() => void loop(), EVERY_MS);
    };
    timer = setTimeout(() => void loop(), 800);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [looking, ask]);

  const pay = async () => {
    setBusy(true);
    setError(null);
    const r = await startOrderPayment(language, mode, order.id).catch(() => null);
    if (r?.ok && r.value.redirectUrl) {
      window.location.assign(r.value.redirectUrl);
      return;
    }
    setBusy(false);
    setError(
      r && !r.ok && r.code === "PAYMENT_UNAVAILABLE"
        ? t("events.checkout.error.payment")
        : t("events.order.error"),
    );
  };

  const checkAgain = () => {
    tries.current = 0;
    setGaveUp(false);
    setAsking(true);
  };

  const cancel = async () => {
    setBusy(true);
    setError(null);
    const r = await cancelOrder(language, mode, order.id).catch(() => null);
    setBusy(false);
    setConfirmCancel(false);
    if (r?.ok) setOrder(r.value);
    else setError(t("events.order.error"));
  };

  const status = order.status;
  const payment = order.payment;
  const fmt = (minor: number) => price(minor, order.currency, language);
  // The event was cancelled after the order was placed: the order is no longer "going", whatever its own status says.
  const voided =
    eventCancelled && (status === "CONFIRMED" || status === "COMPLETED" || status === "CANCELLED");
  const confirmed = !voided && (status === "CONFIRMED" || status === "COMPLETED");
  const expired = voided || status === "EXPIRED" || status === "CANCELLED";
  const failed = payment?.state === "FAILED" || (outcome === "error" && pending);
  const heading = voided
    ? t("web.order.voided.title")
    : confirmed
      ? t("events.order.title.CONFIRMED")
      : status === "EXPIRED"
        ? t("events.order.title.EXPIRED")
        : status === "CANCELLED"
          ? t("events.order.title.CANCELLED")
          : asking
            ? t("events.order.title.checking")
            : failed
              ? t("events.order.title.failed")
              : gaveUp
                ? t("events.order.title.stillWaiting")
                : outcome === "cancel"
                  ? t("events.order.title.cancelledPayment")
                  : t("events.order.title.PENDING_PAYMENT");
  const body = voided
    ? t("web.order.voided.body")
    : confirmed
      ? t("events.order.body.CONFIRMED")
      : status === "EXPIRED"
        ? t("events.order.body.EXPIRED")
        : status === "CANCELLED"
          ? t("events.order.body.CANCELLED")
          : asking
            ? t("events.order.body.checking")
            : failed
              ? t("events.order.body.failed")
              : gaveUp
                ? t("events.order.body.stillWaiting")
                : outcome === "cancel"
                  ? t("events.order.body.cancelledPayment")
                  : t("events.order.body.PENDING_PAYMENT");

  const event = order.event;
  const eventHref = event ? `/${language}/e/${event.organizerSlug}/${event.eventSlug}` : null;
  const tickets = order.lines.filter((l) => l.type === "TICKET" || l.type === "EXTRA");
  // A line reads "General · Event title": the event is already above, so only the ticket's name stays.
  const ticketName = (description: string) =>
    event && description.endsWith(` · ${event.title}`)
      ? description.slice(0, -` · ${event.title}`.length)
      : description;
  const fees = order.lines
    .filter((l) => l.type === "BUYER_FEE")
    .reduce((s, l) => s + l.totalMinor, 0);
  const due = payment?.dueNowMinor ?? order.totalMinor;

  return (
    <>
      <section className="flex flex-col gap-4">
        {confirmed ? (
          <span
            aria-hidden="true"
            className="inline-flex size-14 items-center justify-center rounded-full bg-success-subtle text-success"
          >
            <Icon name="circleCheck" size={28} />
          </span>
        ) : null}
        <h1 className="bv-display-m" role="status">
          {heading}
        </h1>
        <p className="bv-type-body text-lg text-fg-muted">{body}</p>
        {pending && !asking && expiresAt ? (
          <>
            {/* HoldTimer (COMPONENT 6.20): a tabular countdown, in the warning fill for the last two minutes. */}
            <p
              role="timer"
              className={`bv-type-body-strong bv-numeric text-fg ${
                left !== null && left <= 120_000 ? "rounded-lg bg-warning-subtle px-4 py-3" : ""
              }`}
            >
              {left === null
                ? "\u00a0"
                : timeUp
                  ? t("events.order.holdOver")
                  : t("events.order.holdLeft", { time: clock(left) })}
            </p>
            {/* Screen readers hear it at 2:00, 1:00 and 0:30 only. */}
            <span role="status" className="sr-only">
              {left !== null && [120, 60, 30].includes(Math.ceil(left / 1000))
                ? t("events.order.holdLeft", { time: clock(left) })
                : ""}
            </span>
          </>
        ) : null}
        {!online ? <Notice tone="warning">{t("events.order.offline")}</Notice> : null}
        {error ? (
          <Notice tone="danger" alert>
            {error}
          </Notice>
        ) : null}
      </section>

      <section className="flex flex-col gap-1 border-y border-border py-4">
        {event ? (
          <>
            <span className="bv-type-title2 text-fg">{event.title}</span>
            <span className="bv-type-body text-fg">
              {eventStartText(event.startsAt, event.timezone, language)}
              {event.slotLabel ? ` · ${event.slotLabel}` : ""}
            </span>
          </>
        ) : null}
        <span className="bv-type-caption text-fg-muted">
          {t("events.order.number", { number: order.number })}
        </span>
      </section>

      <section className="flex flex-col gap-2">
        {tickets.map((l, i) => (
          <div key={i} className="flex justify-between gap-4">
            <span className="bv-type-body text-fg">
              {l.quantity} × {ticketName(l.description)}
            </span>
            <span className="bv-type-body bv-numeric text-fg">
              {l.totalMinor + l.discountMinor === 0
                ? t("event.ticket.free")
                : fmt(l.totalMinor + l.discountMinor)}
            </span>
          </div>
        ))}
        {fees > 0 ? (
          <div className="flex justify-between gap-4">
            <span className="bv-type-body text-fg-muted">{t("events.order.fee")}</span>
            <span className="bv-type-body bv-numeric text-fg-muted">{fmt(fees)}</span>
          </div>
        ) : null}
        <div className="flex items-baseline justify-between gap-4 border-t border-border pt-2">
          <span className="bv-type-body-strong text-fg">{t("events.order.total")}</span>
          <span className="bv-type-title2 bv-numeric text-fg">
            {order.totalMinor === 0 ? t("event.ticket.free") : fmt(order.totalMinor)}
            {order.totalMinor > 0 && (payment?.state === "PAID" || confirmed)
              ? ` · ${t("events.order.paid")}`
              : ""}
          </span>
        </div>
      </section>

      {order.pickups.length > 0 && !expired ? (
        <section aria-labelledby="pickup-title" className="flex flex-col gap-2">
          <h2 id="pickup-title" className="bv-type-title2 text-fg">
            {t("events.order.pickup.title")}
          </h2>
          <ul className="divide-y divide-border border-y border-border">
            {order.pickups.map((p) => {
              const note = eventText(p.pickupNote, language, language);
              return (
                <li key={p.extraId} className="flex flex-col gap-1 py-3">
                  <span className="bv-type-body-strong text-fg">
                    {p.quantity} × {eventText(p.name, language, language) ?? ""}
                  </span>
                  <span className="bv-type-caption text-fg-muted">
                    {note ?? t("events.order.pickup.default")}
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="bv-type-caption text-fg-muted">
            {t(confirmed ? "events.order.pickup.bring" : "events.order.pickup.afterPay")}
          </p>
        </section>
      ) : null}

      <section className="flex flex-col gap-3">
        {pending ? (
          <>
            {!asking && !timeUp ? (
              <button
                type="button"
                className={`${primaryClass} self-start`}
                disabled={busy || !online}
                onClick={() => void pay()}
              >
                {failed
                  ? t("events.order.tryAgain", { amount: fmt(due) })
                  : t("events.order.pay", { amount: fmt(due) })}
              </button>
            ) : null}
            {!asking && (gaveUp || outcome === "success") ? (
              <button
                type="button"
                className={`${secondaryClass} self-start`}
                disabled={busy}
                onClick={checkAgain}
              >
                {t("events.order.checkAgain")}
              </button>
            ) : null}
            {!asking && !timeUp ? (
              confirmCancel ? (
                <div className="flex flex-col gap-2">
                  <p className="bv-type-body text-fg">{t("events.order.cancel.ask")}</p>
                  <div className="flex flex-wrap gap-3">
                    <button
                      type="button"
                      className={secondaryClass}
                      disabled={busy || !online}
                      onClick={() => void cancel()}
                    >
                      {t("events.order.cancel.yes")}
                    </button>
                    <button
                      type="button"
                      className={quietClass}
                      onClick={() => setConfirmCancel(false)}
                    >
                      {t("events.order.cancel.no")}
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  className={quietDangerClass}
                  disabled={busy}
                  onClick={() => setConfirmCancel(true)}
                >
                  {t("events.order.cancel")}
                </button>
              )
            ) : null}
          </>
        ) : eventHref ? (
          confirmed ? (
            <>
              <Link
                href={
                  mode === "guest"
                    ? `/${language}/tickets/order/${order.id}/tickets`
                    : `/${language}/account/tickets`
                }
                className={`${primaryClass} self-start`}
              >
                {t("events.order.viewTickets")}
              </Link>
              <Link href={eventHref} className={`${secondaryClass} self-start`}>
                {t("events.order.seeEvent")}
              </Link>
            </>
          ) : voided ? (
            <Link href={eventHref} className={`${secondaryClass} self-start`}>
              {t("events.order.seeEvent")}
            </Link>
          ) : (
            <Link href={eventHref} className={`${primaryClass} self-start`}>
              {t("events.order.chooseAgain")}
            </Link>
          )
        ) : null}
      </section>

      {mode === "guest" ? (
        <section className="flex flex-col gap-3 rounded-lg bg-info-subtle p-4">
          <p className="bv-type-body flex gap-3 text-fg">
            <span className="mt-0.5 text-info">
              <Icon name="info" size={18} />
            </span>
            {t("events.order.guest")}
          </p>
          {signedIn ? (
            <ClaimGuestOrders
              language={language}
              intro={t("events.claim.banner")}
              onClaimed={setClaimedCount}
            />
          ) : openSignIn ? (
            <PhoneSignIn language={language} quiet />
          ) : (
            <button
              type="button"
              className={`${secondaryClass} self-start`}
              onClick={() => setOpenSignIn(true)}
            >
              {t("events.order.signIn")}
            </button>
          )}
        </section>
      ) : claimedCount !== null ? (
        <Notice tone="success">{t("events.claim.done", { count: claimedCount })}</Notice>
      ) : null}
    </>
  );
}
