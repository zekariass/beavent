"use client";

import { createTranslator, localized, type Language } from "@beavent/i18n";
import { eventStartText } from "@beavent/venue";
import { defaultDisplayPreferences, formatDualDate, formatDualTime } from "@beavent/calendar";
import { calendarLanguage } from "@beavent/venue";
import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { PhoneSignIn } from "@/components/customer/PhoneSignIn";
import {
  bar,
  Notice,
  primaryClass,
  quietClass,
  secondaryClass,
  useOnline,
} from "@/components/events/ui";
import {
  acceptTransfer,
  declineTransfer,
  loadTransfer,
  type Ticket,
  type TicketTransfer,
} from "@/lib/events/tickets";

type View =
  | { kind: "loading" }
  | { kind: "signedOut" }
  | { kind: "missing" }
  | { kind: "error" }
  | { kind: "offer"; transfer: TicketTransfer }
  | { kind: "accepted"; ticket: Ticket }
  | { kind: "declined" };

/**
 * The page a recipient opens from the message (E-13, recipient side). The link's code is in the part after `#`, which
 * only this browser sees; it is read here and sent with the requests, never put in an address. Signed out, the person
 * signs in on the spot (DD10) and the offer opens where they left off.
 */
export function TransferOffer({
  language,
  transferId,
  signedIn,
}: {
  language: Language;
  transferId: string;
  signedIn: boolean;
}) {
  const t = createTranslator(language);
  const online = useOnline();
  const [view, setView] = useState<View>({ kind: signedIn ? "loading" : "signedOut" });
  // The link's code, read from the address once the page is in the browser.
  const code = useRef<string | null>(null);
  const [error, setError] = useState(false);
  const [pending, start] = useTransition();

  useEffect(() => {
    // The code stays in the address after `#` (only this browser sees it) so it survives signing in on this page; it is
    // taken out once the offer is answered.
    const kept = new URLSearchParams(window.location.hash.slice(1)).get("c");
    code.current = kept;
    if (!signedIn) return;
    let live = true;
    loadTransfer(language, transferId, kept)
      .then((r) => {
        if (!live) return;
        if (r.ok) setView({ kind: "offer", transfer: r.value });
        else
          setView({
            kind: r.code === "NOT_FOUND" || r.code === "UNAUTHENTICATED" ? "missing" : "error",
          });
      })
      .catch(() => live && setView({ kind: "error" }));
    return () => {
      live = false;
    };
  }, [language, transferId, signedIn]);

  if (view.kind === "loading") {
    return (
      <div className="flex flex-col gap-3" aria-busy="true">
        <div className={`${bar} h-8 w-3/4`} />
        <div className={`${bar} h-5 w-1/2`} />
        <div className={`${bar} h-12 w-40`} />
      </div>
    );
  }

  if (view.kind === "signedOut") {
    return (
      <section className="flex flex-col gap-4">
        <h1 className="bv-type-title1 text-fg">{t("events.transfer.offer.titleSomeone")}</h1>
        <p className="bv-type-body text-fg-muted">{t("events.transfer.offer.signIn")}</p>
        <PhoneSignIn language={language} />
      </section>
    );
  }

  if (view.kind === "missing" || view.kind === "error") {
    return (
      <section className="flex flex-col gap-3">
        <h1 className="bv-type-title1 text-fg">
          {t(
            view.kind === "missing"
              ? "events.transfer.unreachable.title"
              : "events.tickets.loadError.title",
          )}
        </h1>
        <p className="bv-type-body text-fg-muted">
          {t(
            view.kind === "missing"
              ? "events.transfer.unreachable.body"
              : "events.tickets.loadError.body",
          )}
        </p>
        <Link href={`/${language}/account/tickets`} className={`${secondaryClass} self-start`}>
          {t("events.tickets.title")}
        </Link>
      </section>
    );
  }

  if (view.kind === "accepted") {
    return (
      <section className="flex flex-col gap-3">
        <h1 className="bv-type-title1 text-fg">{t("events.transfer.accepted.title")}</h1>
        <p className="bv-type-body text-fg-muted">{t("events.transfer.accepted.body")}</p>
        <Link
          href={`/${language}/account/tickets/${view.ticket.id}`}
          className={`${primaryClass} self-start`}
        >
          {t("events.transfer.accepted.show")}
        </Link>
      </section>
    );
  }

  if (view.kind === "declined") {
    return (
      <section className="flex flex-col gap-3">
        <h1 className="bv-type-title1 text-fg">{t("events.transfer.declined.title")}</h1>
        <p className="bv-type-body text-fg-muted">{t("events.transfer.declined.body")}</p>
        <Link href={`/${language}/account/tickets`} className={`${secondaryClass} self-start`}>
          {t("events.tickets.title")}
        </Link>
      </section>
    );
  }

  const o = view.transfer;
  const prefs = {
    ...defaultDisplayPreferences(calendarLanguage(language)),
    timeZone: o.event.timezone,
  };
  const until = `${formatDualDate(o.expiresAt, prefs).primary}, ${formatDualTime(o.expiresAt, prefs).primary}`;
  const title = o.fromName
    ? t("events.transfer.offer.title", { name: o.fromName })
    : t("events.transfer.offer.titleSomeone");

  if (o.status !== "PENDING") {
    const known = ["EXPIRED", "CANCELLED", "ACCEPTED", "DECLINED"].includes(o.status)
      ? o.status
      : "EXPIRED";
    const key = `events.transfer.state.${known as "EXPIRED"}` as const;
    return (
      <section className="flex flex-col gap-3">
        <h1 className="bv-type-title1 text-fg">{t(`${key}.title`)}</h1>
        <p className="bv-type-body text-fg-muted">{t(`${key}.body`)}</p>
        <Link href={`/${language}/account/tickets`} className={`${secondaryClass} self-start`}>
          {t("events.tickets.title")}
        </Link>
      </section>
    );
  }

  return (
    <section className="flex flex-col gap-4">
      <h1 className="bv-type-title1 text-fg">
        {o.role === "SENDER" ? t("events.transfer.yours") : title}
      </h1>
      <div className="flex flex-col gap-1">
        <p className="bv-type-title2 text-fg">{o.event.title}</p>
        <p className="bv-type-body text-fg-muted">
          {eventStartText(o.event.startsAt, o.event.timezone, language)}
        </p>
        <p className="bv-type-body text-fg-muted">{localized(o.ticketType.name, language)}</p>
      </div>
      {o.role === "RECIPIENT" ? (
        <>
          <p className="bv-type-body text-fg-muted">{t("events.transfer.offer.body")}</p>
          <p className="bv-type-caption text-fg-muted">
            {t("events.transfer.offer.until", { time: until })}
          </p>
          {error ? (
            <Notice tone="danger" alert>
              <p>{t("events.transfer.error.generic")}</p>
            </Notice>
          ) : null}
          {!online ? (
            <Notice tone="info">
              <p>{t("events.transfer.offline")}</p>
            </Notice>
          ) : null}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              className={primaryClass}
              disabled={pending || !online}
              onClick={() =>
                start(async () => {
                  setError(false);
                  const r = await acceptTransfer(language, transferId, code.current).catch(
                    () => null,
                  );
                  if (r?.ok) {
                    window.history.replaceState(null, "", window.location.pathname);
                    setView({ kind: "accepted", ticket: r.value });
                  } else if (r?.code === "CONFLICT") {
                    // It ended while the page was open: show what it is now.
                    const again = await loadTransfer(language, transferId, code.current).catch(
                      () => null,
                    );
                    if (again?.ok) setView({ kind: "offer", transfer: again.value });
                    else setError(true);
                  } else setError(true);
                })
              }
            >
              {t("events.transfer.accept")}
            </button>
            <button
              type="button"
              className={quietClass}
              disabled={pending || !online}
              onClick={() =>
                start(async () => {
                  setError(false);
                  const r = await declineTransfer(language, transferId, code.current).catch(
                    () => null,
                  );
                  if (r?.ok) {
                    window.history.replaceState(null, "", window.location.pathname);
                    setView({ kind: "declined" });
                  } else setError(true);
                })
              }
            >
              {t("events.transfer.decline")}
            </button>
          </div>
        </>
      ) : null}
    </section>
  );
}
