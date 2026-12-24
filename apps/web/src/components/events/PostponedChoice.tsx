"use client";

import { createTranslator, type Language } from "@beavent/i18n";
import { price } from "@beavent/venue";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Notice, primaryClass, secondaryClass } from "@/components/events/ui";
import { askPostponementRefund, type OrderMode } from "@/lib/events/actions";

/**
 * What a ticket holder does when the event was postponed (frame EV4): keep the tickets (nothing to send: they stay
 * valid) or ask for the money back for the whole order. The time to ask is the organizer's (the server says when it has
 * passed); asking is confirmed first, because the tickets of the order stop working. A guest asks with the key kept on
 * this browser.
 */
export function PostponedChoice({
  language,
  mode,
  orderId,
}: {
  language: Language;
  mode: OrderMode;
  orderId: string;
}) {
  const t = createTranslator(language);
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [kept, setKept] = useState(false);
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [pending, start] = useTransition();

  const refund = () =>
    start(async () => {
      setMessage(null);
      const r = await askPostponementRefund(language, mode, orderId).catch(() => null);
      if (r?.ok) {
        setAsking(false);
        setMessage({
          tone: "success",
          text: t("tickets.state.postponed.done", {
            amount: price(r.value.refundedMinor, r.value.currency, language),
          }),
        });
        router.refresh();
      } else {
        setMessage({
          tone: "danger",
          text: t(
            r && !r.ok && r.code === "CONFLICT"
              ? "tickets.state.postponed.closed"
              : "events.order.error",
          ),
        });
      }
    });

  if (message?.tone === "success") return <Notice tone="success">{message.text}</Notice>;
  return (
    <div className="flex flex-col gap-3">
      {message ? (
        <Notice tone="danger" alert>
          {message.text}
        </Notice>
      ) : null}
      {kept ? (
        <p role="status" className="bv-type-body text-fg">
          {t("web.event.kept")}
        </p>
      ) : asking ? (
        <div className="flex flex-col gap-3">
          <p className="bv-type-body text-fg">{t("tickets.state.postponed.ask")}</p>
          <div className="flex flex-wrap gap-3">
            <button type="button" disabled={pending} onClick={refund} className={primaryClass}>
              {t("tickets.state.postponed.confirm")}
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={() => setAsking(false)}
              className={secondaryClass}
            >
              {t("events.order.cancel.no")}
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-3">
          <button type="button" onClick={() => setKept(true)} className={primaryClass}>
            {t("tickets.state.postponed.keep")}
          </button>
          <button type="button" onClick={() => setAsking(true)} className={secondaryClass}>
            {t("tickets.state.postponed.refund")}
          </button>
        </div>
      )}
    </div>
  );
}
