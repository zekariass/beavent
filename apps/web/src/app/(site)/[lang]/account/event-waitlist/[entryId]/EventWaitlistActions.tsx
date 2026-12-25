"use client";

import { createTranslator, type Language } from "@beavent/i18n";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import {
  Notice,
  primaryClass,
  quietClass,
  quietDangerClass,
  secondaryClass,
} from "@/components/events/ui";
import { useCountdown } from "@/components/events/use-countdown";
import { heldUntilText, leftText } from "@/components/events/waitlist-time";
import { leaveEventWaitlist } from "@/lib/events/waitlist-actions";

/**
 * What can be done with a place on an event's waitlist: with an open offer, the time left (counting down), Buy tickets
 * (the event's checkout with the held tickets) and Let them go; while waiting, Leave the waitlist. Leaving asks first.
 */
export function EventWaitlistActions({
  language,
  entryId,
  buyHref,
  offer,
  zone,
}: {
  language: Language;
  entryId: string;
  buyHref: string;
  /** The open offer, if any. */
  offer: { quantity: number; expiresAt: string } | null;
  zone: string;
}) {
  const t = createTranslator(language);
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const left = useCountdown(offer?.expiresAt);
  const ran = offer !== null && left <= 0;
  const remaining = Number.isFinite(left) ? leftText(left) : null;
  // The offer ran out while the page was open: the server's view says what happened (the next person has it).
  useEffect(() => {
    if (!ran) return;
    const timer = setTimeout(() => router.refresh(), 3000);
    return () => clearTimeout(timer);
  }, [ran, router]);

  const leave = () =>
    start(async () => {
      setError(null);
      const r = await leaveEventWaitlist(language, entryId);
      if (r.ok) router.refresh();
      else setError(r.message || t("booking.error"));
    });

  return (
    <section className="flex flex-col gap-4">
      {error ? (
        <Notice tone="danger" alert>
          {error}
        </Notice>
      ) : null}
      {offer && !ran ? (
        <>
          <Notice tone="info">
            <span className="bv-type-body-strong bv-numeric" aria-live="off">
              {remaining
                ? t("event-waitlist.offer.heldFor", { time: remaining })
                : t("event-waitlist.offer.heldUntil", {
                    time: heldUntilText(offer.expiresAt, zone, language),
                  })}
            </span>
            {remaining ? (
              <span className="bv-type-label text-fg-muted">
                {t("event-waitlist.offer.heldUntil", {
                  time: heldUntilText(offer.expiresAt, zone, language),
                })}
              </span>
            ) : null}
          </Notice>
          <Link href={buyHref} className={`${primaryClass} self-start`}>
            {t("event-waitlist.offer.buy")}
          </Link>
        </>
      ) : null}
      {ran ? <Notice tone="warning">{t("event-waitlist.offer.expired")}</Notice> : null}
      {confirming ? (
        <div className="flex flex-col gap-2 border-t border-border pt-3">
          <p className="bv-type-body-strong text-fg">{t("event-waitlist.leaveTitle")}</p>
          <p className="bv-type-body text-fg-muted">
            {offer && !ran ? t("event-waitlist.leaveOfferBody") : t("event-waitlist.leaveBody")}
          </p>
          <div className="flex flex-wrap gap-3">
            <button type="button" className={secondaryClass} disabled={pending} onClick={leave}>
              {offer && !ran ? t("event-waitlist.offer.letGo") : t("event-waitlist.leave")}
            </button>
            <button type="button" className={quietClass} onClick={() => setConfirming(false)}>
              {t("event-waitlist.stay")}
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className={quietDangerClass} onClick={() => setConfirming(true)}>
          {offer && !ran ? t("event-waitlist.offer.letGo") : t("event-waitlist.leave")}
        </button>
      )}
    </section>
  );
}
