"use client";

import { createTranslator, type Language } from "@beavent/i18n";
import { eventStartText, price } from "@beavent/venue";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { TicketPicker, type PickerEmbed } from "@/components/events/TicketPicker";
import { Notice, primaryClass, secondaryClass, useOnline } from "@/components/events/ui";
import { EMBED_SOURCE, parentOrigin, type EmbedMessage } from "@/lib/embed";
import type { EventOrder } from "@/lib/events/actions";
import { checkEmbeddedPayment, placeEmbeddedOrder, restartEmbeddedPayment } from "./actions";

type PickerProps = Parameters<typeof TicketPicker>[0];
type Placed = { order: EventOrder; accessKey: string; payUrl: string | null };

/** How often and how long the widget asks the provider's answer while the buyer pays in the other tab. */
const EVERY_MS = 4000;
const GIVE_UP_AFTER = 90;

/**
 * The ticket flow of the embeddable widget (plan 8.6): the same ticket picker and guest checkout as the event page, in a
 * frame with no cookie. The guest order's key lives in this component's state only; it is never stored. A paid order's
 * provider page opens from a link in a new tab, and the widget asks for the result while the buyer is away. It tells
 * the page around it its height and, when an order exists, `purchased` with the order number (nothing personal), to
 * the one listed origin that frames it (see `lib/embed.ts`).
 */
export function EmbedTickets({
  language,
  allowedOrigins,
  siteName,
  eventHref,
  head,
  dates,
  picker,
}: {
  language: Language;
  allowedOrigins: string[];
  siteName: string;
  /** The event's own page on the site, for "open on Beavent". */
  eventHref: string;
  head: {
    title: string;
    organizerName: string;
    when: string | null;
    where: string | null;
    notice: string | null;
  };
  dates: { id: string; href: string; text: string; current: boolean }[];
  picker: Omit<PickerProps, "embed">;
}) {
  const t = useMemo(() => createTranslator(language), [language]);
  const online = useOnline();
  const [placed, setPlaced] = useState<Placed | null>(null);
  const [order, setOrder] = useState<EventOrder | null>(null);
  const [payUrl, setPayUrl] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const tries = useRef(0);

  const embed: PickerEmbed = useMemo(
    () => ({
      placeOrder: (body) => placeEmbeddedOrder(language, picker.organizer, picker.event, body),
      placed: (r) => {
        setPlaced(r);
        setOrder(r.order);
        setPayUrl(r.payUrl);
      },
    }),
    [language, picker.organizer, picker.event],
  );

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
  // The address of this site, for the link to the tickets (only known in the browser).
  const origin = useSyncExternalStore(
    () => () => {},
    () => window.location.origin,
    () => "",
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
  const status = order?.status;
  const reference = order?.number;
  useEffect(() => {
    if (!target || !status || !reference) return;
    const message: EmbedMessage = {
      source: EMBED_SOURCE,
      version: 1,
      type: "purchased",
      status,
      reference,
    };
    window.parent.postMessage(message, target);
  }, [target, status, reference]);

  // --- waiting for the payment ---------------------------------------------------------------------------------
  const orderId = placed?.order.id;
  const accessKey = placed?.accessKey;
  const waiting = status === "PENDING_PAYMENT";
  const ask = async () => {
    if (!orderId || !accessKey) return;
    setAsking(true);
    const r = await checkEmbeddedPayment(language, orderId, accessKey).catch(() => null);
    setAsking(false);
    if (r?.ok) {
      setOrder(r.order);
      setProblem(null);
    } else setProblem(t("events.order.error"));
  };
  useEffect(() => {
    if (!waiting || !orderId || !accessKey || !online) return;
    let live = true;
    const timer = setInterval(async () => {
      if (tries.current++ >= GIVE_UP_AFTER) return clearInterval(timer);
      const r = await checkEmbeddedPayment(language, orderId, accessKey).catch(() => null);
      if (live && r?.ok) setOrder(r.order);
    }, EVERY_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [waiting, orderId, accessKey, online, language]);
  const again = async () => {
    if (!orderId || !accessKey) return;
    setAsking(true);
    const r = await restartEmbeddedPayment(language, orderId, accessKey).catch(() => null);
    setAsking(false);
    if (r?.ok && r.payUrl) {
      setPayUrl(r.payUrl);
      setProblem(null);
    } else setProblem(t("embed.tickets.pay.unavailable"));
  };

  const footer = (
    <p className="bv-type-caption text-fg-muted">
      <a
        href={eventHref}
        target="_blank"
        rel="noopener noreferrer"
        className="underline underline-offset-4"
      >
        {t("embed.tickets.poweredBy", { name: siteName })}
      </a>
    </p>
  );

  // --- after the order ---------------------------------------------------------------------------------------
  if (order) {
    const ev = order.event;
    const money_ = (minor: number) => price(minor, order.currency, language);
    const ended = order.status === "EXPIRED" || order.status === "CANCELLED";
    const tickets = `${origin}/${language}/tickets/open#o=${orderId}&k=${accessKey}`;
    return (
      <div className="mx-auto flex w-full max-w-xl flex-col gap-6 px-4 py-6">
        <h1 className="bv-type-title1 text-fg" role="status">
          {waiting
            ? t("events.order.title.PENDING_PAYMENT")
            : order.status === "EXPIRED"
              ? t("events.order.title.EXPIRED")
              : order.status === "CANCELLED"
                ? t("events.order.title.CANCELLED")
                : t("events.order.title.CONFIRMED")}
        </h1>
        <div className="flex flex-col gap-1">
          <p className="bv-type-body-strong text-fg">{ev?.title ?? head.title}</p>
          {ev ? (
            <p className="bv-type-body text-fg">
              {eventStartText(ev.startsAt, ev.timezone, language)}
            </p>
          ) : null}
          <p className="bv-type-caption text-fg-muted">
            {t("events.order.number", { number: order.number })}
            {order.totalMinor > 0 ? ` · ${money_(order.totalMinor)}` : ""}
          </p>
        </div>
        {!online ? <Notice tone="warning">{t("embed.offline")}</Notice> : null}
        {problem ? (
          <Notice tone="danger" alert>
            {problem}
          </Notice>
        ) : null}
        {waiting ? (
          <div className="flex flex-col gap-3">
            <p className="bv-type-body text-fg-muted">
              {payUrl ? t("embed.tickets.pay.body") : t("embed.tickets.pay.unavailable")}
            </p>
            {payUrl ? (
              <a href={payUrl} target="_blank" rel="noopener noreferrer" className={primaryClass}>
                {t("embed.pay.button")}
              </a>
            ) : (
              <button
                type="button"
                className={primaryClass}
                disabled={asking}
                onClick={() => void again()}
              >
                {t("embed.retry")}
              </button>
            )}
            <button
              type="button"
              className={secondaryClass}
              disabled={asking || !online}
              onClick={() => void ask()}
            >
              {asking ? t("events.checkout.working") : t("events.order.checkAgain")}
            </button>
          </div>
        ) : ended ? (
          <div className="flex flex-col gap-3">
            <p className="bv-type-body text-fg-muted">
              {t(`events.order.body.${order.status as "EXPIRED"}`)}
            </p>
            <button
              type="button"
              className={secondaryClass}
              onClick={() => window.location.reload()}
            >
              {t("events.order.chooseAgain")}
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <p className="bv-type-body text-fg-muted">{t("embed.tickets.done.body")}</p>
            <a href={tickets} target="_blank" rel="noopener noreferrer" className={primaryClass}>
              {t("events.order.viewTickets")}
            </a>
          </div>
        )}
        {footer}
      </div>
    );
  }

  // --- choosing -------------------------------------------------------------------------------------------------
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-6 px-4 py-4">
      <header className="flex flex-col gap-1">
        <h1 className="bv-type-title1 text-fg">{head.title}</h1>
        <p className="bv-type-label text-fg-muted">{t("event.by", { name: head.organizerName })}</p>
        {head.when ? <p className="bv-type-body-strong text-fg">{head.when}</p> : null}
        {head.where ? <p className="bv-type-label text-fg-muted">{head.where}</p> : null}
      </header>
      {head.notice ? <Notice tone="info">{head.notice}</Notice> : null}
      {dates.length > 1 ? (
        <section className="flex flex-col gap-2" aria-labelledby="dates-title">
          <h2 id="dates-title" className="bv-type-title2 text-fg">
            {t("event.dates")}
          </h2>
          <ul className="divide-y divide-border border-y border-border">
            {dates.map((d) => (
              <li key={d.id}>
                <a
                  href={d.href}
                  aria-current={d.current ? "true" : undefined}
                  className="bv-type-body flex min-h-12 items-center py-2 text-fg hover:text-primary aria-[current=true]:font-semibold focus-visible:outline-2 focus-visible:outline-focus"
                >
                  {d.text}
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <TicketPicker {...picker} embed={embed} />
      {footer}
    </div>
  );
}
