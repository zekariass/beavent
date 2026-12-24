"use client";

import type { Language } from "@beavent/i18n";
import {
  dualDayLine,
  money,
  quoteRequestsPath,
  shortDay,
  stillToPayMinor,
  vendorBookingPath,
  type VendorBooking,
} from "@beavent/venue/vendors";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { primaryClass, secondaryClass } from "@/components/events/ui";
import { translator } from "@/lib/i18n";
import { acceptVendorQuote, checkVendorPayment } from "@/lib/vendors/actions";

/** How often and how long the page asks while the provider has not said yet (a payment can take a minute). */
const EVERY_MS = 3000;
const GIVE_UP_AFTER = 40;

/**
 * Where the payment provider sends the person back to after the deposit: "checking your payment", then booked, declined,
 * cancelled, still waiting or run out of time. Everything shown comes from Beavent's answer, never from the redirect.
 */
export function VendorPaymentStatus({
  language,
  outcome,
  initial,
}: {
  language: Language;
  outcome: "success" | "cancel" | "error" | "pending";
  initial: VendorBooking;
}) {
  const t = translator(language);
  const [booking, setBooking] = useState(initial);
  const [asking, setAsking] = useState(outcome === "success" && initial.status === "HELD");
  const [gaveUp, setGaveUp] = useState(false);
  const [busy, setBusy] = useState(false);
  const tries = useRef(0);

  const ask = useCallback(async () => {
    const result = await checkVendorPayment(language, initial.id);
    if (result.ok) setBooking(result.value);
    return result.ok ? result.value : null;
  }, [language, initial.id]);

  // A redirect that said "error" or "cancel" is not proof either: look once, so a decline reads as one.
  useEffect(() => {
    if (outcome === "success" || initial.status !== "HELD") return;
    const timer = setTimeout(() => void ask(), 0);
    return () => clearTimeout(timer);
  }, [outcome, initial.status, ask]);

  useEffect(() => {
    if (!asking) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const loop = async () => {
      const next = await ask();
      if (stopped) return;
      tries.current += 1;
      if (next?.status !== "HELD") setAsking(false);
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
  }, [asking, ask]);

  const pay = async () => {
    setBusy(true);
    const result = await acceptVendorQuote(language, booking.quoteId);
    if (result.ok && result.value.payment.redirectUrl) {
      window.location.assign(result.value.payment.redirectUrl);
      return;
    }
    setBusy(false);
  };

  const name = booking.vendorName ?? "";
  const paid = booking.status === "CONFIRMED" || booking.status === "COMPLETED";
  const closed =
    booking.status === "EXPIRED" ||
    booking.status === "CANCELLED" ||
    booking.paymentState === "EXPIRED";
  const failed = booking.paymentState === "FAILED" || (outcome === "error" && !paid && !closed);
  const title = paid
    ? t("eventServices.booked.title", { name })
    : closed
      ? t("payment.title.expired")
      : asking
        ? t("payment.title.checking")
        : failed
          ? t("payment.title.failed")
          : gaveUp
            ? t("payment.title.stillWaiting")
            : outcome === "cancel"
              ? t("payment.title.cancelled")
              : t("payment.title.pending");
  const body = paid
    ? t("eventServices.booked.body", { name })
    : closed
      ? t("eventServices.booking.expiredBody")
      : asking
        ? t("payment.body.checking")
        : failed
          ? t("payment.body.failed")
          : gaveUp
            ? t("payment.body.stillWaiting")
            : outcome === "cancel"
              ? t("payment.body.cancelled")
              : null;
  const rest = stillToPayMinor(booking);

  return (
    <>
      <section className="flex flex-col gap-3">
        <h1 className="bv-display-m" role="status">
          {title}
        </h1>
        {body ? <p className="bv-type-body max-w-prose text-fg-muted">{body}</p> : null}
      </section>
      <section className="flex flex-col gap-1 border-y border-border py-3">
        <span className="bv-type-body-strong text-fg">{name}</span>
        <span className="bv-type-body text-fg">{booking.description}</span>
        <span className="bv-type-caption text-fg-muted">
          {dualDayLine(booking.eventOn, language)}
        </span>
      </section>
      <dl className="flex flex-col gap-2">
        <div className="flex justify-between gap-4">
          <dt className="bv-type-body text-fg-muted">{t("eventServices.booking.deposit")}</dt>
          <dd className="bv-type-body-strong text-fg">
            {money(booking.deposit, language)}
            {paid ? ` · ${t("payment.paid")}` : ""}
          </dd>
        </div>
        {paid && rest > 0 ? (
          <div className="flex justify-between gap-4">
            <dt className="bv-type-body text-fg-muted">
              {t("eventServices.booking.rest", { date: shortDay(booking.balanceDueOn, language) })}
            </dt>
            <dd className="bv-type-body text-fg">
              {money({ amountMinor: rest, currency: booking.total.currency }, language)}
            </dd>
          </div>
        ) : null}
      </dl>
      <section className="flex flex-col gap-3">
        {paid ? (
          <Link href={vendorBookingPath(language, booking.id)} className={primaryClass}>
            {t("eventServices.booked.see")}
          </Link>
        ) : closed ? (
          <Link href={quoteRequestsPath(language, booking.requestId)} className={primaryClass}>
            {t("eventServices.booking.seeQuotes")}
          </Link>
        ) : !asking ? (
          <>
            <button
              type="button"
              className={primaryClass}
              disabled={busy}
              onClick={() => void pay()}
            >
              {failed
                ? t("payment.tryAgain", { amount: money(booking.deposit, language) })
                : t("payment.payNow", { amount: money(booking.deposit, language) })}
            </button>
            <button
              type="button"
              className={secondaryClass}
              disabled={busy}
              onClick={() => {
                tries.current = 0;
                setGaveUp(false);
                setAsking(true);
              }}
            >
              {t("payment.checkAgain")}
            </button>
          </>
        ) : null}
      </section>
    </>
  );
}
