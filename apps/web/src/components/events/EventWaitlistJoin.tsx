"use client";

import { createTranslator, type Language } from "@beavent/i18n";
import { pick } from "@beavent/venue";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { PhoneSignIn } from "@/components/customer/PhoneSignIn";
import {
  Notice,
  inputClass,
  primaryClass,
  quietClass,
  secondaryClass,
} from "@/components/events/ui";
import { joinEventWaitlist, type EventWaitlistEntry } from "@/lib/events/waitlist-actions";

/** A sold-out ticket type someone can wait for, with how many one person may ask for. */
export type WaitableType = { id: string; label: string; min: number; max: number };

/**
 * The waitlist of a sold-out date (frame M-EV-03 on the web): "Join the waitlist" opens a short form under the
 * tickets (which type, how many, the consent to be told), with the sign-in inline when needed (DD10). Someone already
 * waiting sees their place in line and a link to it.
 */
export function EventWaitlistJoin({
  language,
  organizer,
  event,
  occurrenceId,
  types,
  entry,
  signedIn,
  allSoldOut,
}: {
  language: Language;
  organizer: string;
  event: string;
  occurrenceId: string;
  types: WaitableType[];
  /** The person's active place for this date, if any. */
  entry: EventWaitlistEntry | null;
  signedIn: boolean;
  /** Every type is sold out (the notice above says so); otherwise this block says some are. */
  allSoldOut: boolean;
}) {
  const t = createTranslator(language);
  const router = useRouter();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [typeId, setTypeId] = useState(types[0]?.id ?? "");
  const [quantity, setQuantity] = useState(Math.max(1, types[0]?.min ?? 1));
  const [consent, setConsent] = useState(false);
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [joined, setJoined] = useState<EventWaitlistEntry | null>(null);
  // The session ran out since the page was drawn: sign in again, inline.
  const [expired, setExpired] = useState(false);
  const [pending, start] = useTransition();
  const chosen = types.find((x) => x.id === typeId) ?? types[0];
  const min = Math.max(1, chosen?.min ?? 1);
  const max = Math.max(min, chosen?.max ?? 1);

  const place = joined ?? entry;
  if (place) {
    const name =
      types.find((x) => x.id === place.ticketTypeId)?.label ?? pick(place.ticketTypeName, language);
    return (
      <div className="flex flex-col gap-2">
        {joined ? (
          <Notice tone="success">
            <span className="bv-type-body-strong">{t("event-waitlist.joined.title")}</span>
            <span>
              {t("event-waitlist.joined.body", { position: joined.position ?? 1, ticket: name })}
            </span>
          </Notice>
        ) : (
          <p className="bv-type-body text-fg">
            {place.status === "OFFERED"
              ? t("event-waitlist.status.OFFERED")
              : place.position
                ? t("event-waitlist.onIt", { position: place.position })
                : t("event-waitlist.onItPlain")}
          </p>
        )}
        <Link href={`/${language}/account/event-waitlist/${place.id}`} className={quietClass}>
          {place.status === "OFFERED" ? t("event-waitlist.offer.buy") : t("event-waitlist.view")}
        </Link>
      </div>
    );
  }

  const submit = () => {
    setTried(true);
    if (!consent || !chosen) return;
    setError(null);
    start(async () => {
      const r = await joinEventWaitlist(language, {
        organizer,
        event,
        occurrenceId,
        ticketTypeId: chosen.id,
        quantity: Math.min(max, Math.max(min, quantity)),
        consent,
      });
      if (r.ok) {
        setJoined(r.value);
        router.refresh();
      } else if (r.code === "UNAUTHENTICATED") {
        setExpired(true);
      } else {
        setError(r.message || t("booking.error"));
        if (r.code === "CONFLICT") router.refresh();
      }
    });
  };

  return (
    <div className="flex flex-col gap-3">
      {!allSoldOut ? (
        <p className="bv-type-body text-fg-muted">{t("event-waitlist.someSoldOut")}</p>
      ) : null}
      {!open ? (
        <button
          type="button"
          className={`${allSoldOut ? primaryClass : secondaryClass} self-start`}
          onClick={() => setOpen(true)}
        >
          {t("event-waitlist.join")}
        </button>
      ) : (
        <section aria-labelledby={`${id}-title`} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <h3 id={`${id}-title`} className="bv-type-title2 text-fg">
              {t("event-waitlist.join.title")}
            </h3>
            <p className="bv-type-body max-w-prose text-fg-muted">
              {t("event-waitlist.join.intro")}
            </p>
          </div>
          {!signedIn || expired ? (
            <div className="flex flex-col gap-3">
              <p className="bv-type-body text-fg">{t("event-waitlist.join.signIn")}</p>
              <PhoneSignIn
                language={language}
                onSignedIn={() => setExpired(false)}
                quiet={!allSoldOut}
              />
            </div>
          ) : (
            <>
              {error ? (
                <Notice tone="danger" alert>
                  {error}
                </Notice>
              ) : null}
              {types.length > 1 ? (
                <label className="flex max-w-md flex-col gap-2">
                  <span className="bv-type-label text-fg">{t("event-waitlist.join.ticket")}</span>
                  <select
                    value={typeId}
                    onChange={(e) => {
                      setTypeId(e.target.value);
                      const next = types.find((x) => x.id === e.target.value);
                      setQuantity(Math.max(1, next?.min ?? 1));
                    }}
                    className={inputClass}
                  >
                    {types.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.label}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <p className="bv-type-body text-fg">{chosen?.label}</p>
              )}
              {max > min ? (
                <label className="flex max-w-md flex-col gap-2">
                  <span className="bv-type-label text-fg">{t("event-waitlist.join.quantity")}</span>
                  <select
                    value={quantity}
                    onChange={(e) => setQuantity(Number(e.target.value))}
                    className={inputClass}
                  >
                    {Array.from({ length: max - min + 1 }, (_, i) => min + i).map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              <label className="flex min-h-12 max-w-prose items-start gap-3">
                <input
                  type="checkbox"
                  checked={consent}
                  onChange={(e) => setConsent(e.target.checked)}
                  aria-describedby={tried && !consent ? `${id}-consent` : undefined}
                  className="mt-1 size-5 shrink-0 accent-primary"
                />
                <span className="bv-type-body text-fg">{t("event-waitlist.join.consent")}</span>
              </label>
              {tried && !consent ? (
                <p id={`${id}-consent`} className="bv-type-label text-danger">
                  {t("event-waitlist.join.consentRequired")}
                </p>
              ) : null}
              <button
                type="button"
                className={`${allSoldOut ? primaryClass : secondaryClass} self-start`}
                disabled={pending}
                onClick={submit}
              >
                {t("event-waitlist.join.submit")}
              </button>
            </>
          )}
        </section>
      )}
    </div>
  );
}
