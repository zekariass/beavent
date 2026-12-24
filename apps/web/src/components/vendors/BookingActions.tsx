"use client";

import { defaultDisplayPreferences, formatDualDate, formatDualTime } from "@beavent/calendar";
import type { Language } from "@beavent/i18n";
import { calendarLanguage } from "@beavent/venue";
import {
  cancelOutcome,
  cancelOutcomeSentence,
  money,
  type VendorBooking,
} from "@beavent/venue/vendors";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Notice, primaryClass, quietDangerClass, secondaryClass } from "@/components/events/ui";
import { translator } from "@/lib/i18n";
import {
  acceptVendorQuote,
  cancelVendorBooking,
  checkVendorPayment,
  restPaymentLink,
} from "@/lib/vendors/actions";
import { failureText } from "@/lib/vendors/message";

/**
 * Cancel a booking: says what comes back (and what the vendor keeps) before asking, then updates the page in place. The
 * sentence is read as of `now` (when the page was rendered), in the vendor's time zone.
 */
export function CancelVendorBooking({
  language,
  booking,
  now,
}: {
  language: Language;
  booking: VendorBooking;
  now: number;
}) {
  const t = translator(language);
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!asking)
    return (
      <button type="button" onClick={() => setAsking(true)} className={quietDangerClass}>
        {t("eventServices.booking.cancel")}
      </button>
    );
  return (
    <div
      role="dialog"
      aria-labelledby="cancel-vendor-title"
      className="flex flex-col gap-3 rounded-lg border border-border p-4"
    >
      <h2 id="cancel-vendor-title" className="bv-type-title2 text-fg">
        {t("eventServices.booking.cancel.title")}
      </h2>
      <p className="bv-type-body text-fg">
        {cancelOutcomeSentence(cancelOutcome(booking, now), booking, language, t)}
      </p>
      {error ? (
        <p role="alert" className="bv-type-body text-fg">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const result = await cancelVendorBooking(language, booking.id);
              if (result.ok) {
                setAsking(false);
                router.refresh();
              } else
                setError(
                  result.status === 0
                    ? failureText(result, t, language)
                    : t("eventServices.booking.cancel.error"),
                );
            })
          }
          className="bv-type-label inline-flex min-h-12 items-center justify-center rounded-lg bg-danger px-5 text-on-danger focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
        >
          {t("eventServices.booking.cancel.confirm")}
        </button>
        <button type="button" onClick={() => setAsking(false)} className={secondaryClass}>
          {t("eventServices.booking.cancel.keep")}
        </button>
      </div>
    </div>
  );
}

/**
 * "Get a link to pay the rest": the rest is paid through a payment link, here or sent on to whoever pays. The link is
 * asked for when the button is pressed; nothing is charged by asking.
 */
export function RestPaymentLink({
  language,
  booking,
}: {
  language: Language;
  booking: VendorBooking;
}) {
  const t = translator(language);
  const [link, setLink] = useState<{ url: string; until: string; amount: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, start] = useTransition();
  const prefs = defaultDisplayPreferences(calendarLanguage(language), booking.timezone);
  const ask = () =>
    start(async () => {
      setError(null);
      const result = await restPaymentLink(language, booking.id);
      if (result.ok)
        setLink({
          url: result.value.url,
          amount: money(result.value.amount, language),
          until: `${formatDualDate(result.value.expiresAt, prefs, { year: false }).primary}, ${formatDualTime(result.value.expiresAt, prefs).primary}`,
        });
      else
        setError(
          failureText(result, t, language, {
            409: t("eventServices.booking.restSheet.none"),
            503: t("eventServices.payUnavailable"),
          }),
        );
    });
  return (
    <div className="flex flex-col gap-3">
      {link ? (
        <div className="flex flex-col gap-3 rounded-lg border border-border p-4">
          <h2 className="bv-type-title2 text-fg">{t("eventServices.booking.restSheet.title")}</h2>
          <p className="bv-type-body text-fg">
            {t("eventServices.booking.restSheet.body", { amount: link.amount, until: link.until })}
          </p>
          <div className="flex flex-wrap gap-3">
            <a href={link.url} className={primaryClass}>
              {t("eventServices.booking.restSheet.open")}
            </a>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard
                  .writeText(link.url)
                  .then(() => setCopied(true))
                  .catch(() => undefined);
              }}
              className={secondaryClass}
            >
              {copied ? t("vendorsWeb.booking.copied") : t("vendorsWeb.booking.copyLink")}
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          disabled={pending}
          onClick={ask}
          className={`${secondaryClass} self-start`}
        >
          {t("eventServices.booking.payRest")}
        </button>
      )}
      {error ? (
        <Notice tone="warning" alert>
          {error}
        </Notice>
      ) : null}
    </div>
  );
}

/**
 * The deposit of a booking that is still being paid: pay it (accepting the same quote again resumes the same payment)
 * or ask where the payment stands after paying on the provider's page.
 */
export function PayDeposit({ language, booking }: { language: Language; booking: VendorBooking }) {
  const t = translator(language);
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          disabled={pending}
          className={primaryClass}
          onClick={() =>
            start(async () => {
              setError(null);
              const result = await acceptVendorQuote(language, booking.quoteId);
              if (result.ok && result.value.payment.redirectUrl)
                window.location.assign(result.value.payment.redirectUrl);
              else if (result.ok) router.refresh();
              else
                setError(
                  failureText(result, t, language, { 503: t("eventServices.payUnavailable") }),
                );
            })
          }
        >
          {t("payment.payNow", { amount: money(booking.deposit, language) })}
        </button>
        <button
          type="button"
          disabled={pending}
          className={secondaryClass}
          onClick={() =>
            start(async () => {
              const result = await checkVendorPayment(language, booking.id);
              if (result.ok) router.refresh();
              else setError(failureText(result, t, language));
            })
          }
        >
          {t("payment.checkAgain")}
        </button>
      </div>
      {error ? (
        <Notice tone="danger" alert>
          {error}
        </Notice>
      ) : null}
    </div>
  );
}
