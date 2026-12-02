"use client";

import { createTranslator, type Language } from "@beavent/i18n";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { PhoneSignIn } from "@/components/customer/PhoneSignIn";
import { quietClass } from "@/components/events/ui";
import { openTicketLink } from "@/lib/events/tickets";

/**
 * Where the link in a guest's text message lands. The order's key is in the part after `#`, which the browser never
 * sends to any server: this page reads it, takes it out of the address bar at once, and trades it for the same httpOnly
 * cookie checkout sets. The tickets then open at an address with no secret in it.
 */
export function OpenTicketLink({ language }: { language: Language }) {
  const t = createTranslator(language);
  const router = useRouter();
  const [failed, setFailed] = useState(false);
  // What the address held. Kept here because the address is emptied at once (and an effect may run twice).
  const link = useRef<{ orderId: string | null; key: string | null } | null>(null);

  useEffect(() => {
    if (!link.current) {
      const params = new URLSearchParams(window.location.hash.slice(1));
      link.current = { orderId: params.get("o"), key: params.get("k") };
      window.history.replaceState(null, "", window.location.pathname);
    }
    const { orderId, key } = link.current;
    let live = true;
    const attempt =
      orderId && key
        ? openTicketLink(language, orderId, key)
        : Promise.resolve({ ok: false } as const);
    attempt
      .then((r) => {
        if (!live) return;
        if (r.ok) router.replace(`/${language}/tickets/order/${r.value.orderId}/tickets`);
        else setFailed(true);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [language, router]);

  if (!failed) {
    return (
      <p role="status" className="bv-type-title2 text-fg">
        {t("events.open.title")}
      </p>
    );
  }
  return (
    <section className="flex flex-col gap-4">
      <h1 className="bv-type-title1 text-fg">{t("events.open.error.title")}</h1>
      <p className="bv-type-body text-fg-muted">{t("events.open.error.body")}</p>
      <PhoneSignIn language={language} />
      <a href={`/${language}/account/tickets`} className={quietClass}>
        {t("events.tickets.title")}
      </a>
    </section>
  );
}
