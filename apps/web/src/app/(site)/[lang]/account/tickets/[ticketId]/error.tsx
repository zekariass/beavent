"use client";

import { isLanguage } from "@beavent/i18n";
import { useParams } from "next/navigation";
import { primaryClass } from "@/components/events/ui";
import { translator } from "@/lib/i18n";

/** The ticket did not load (the API or the network failed): say so and offer a retry; the ticket itself is safe. */
export default function TicketError({ reset }: { error: Error; reset: () => void }) {
  const lang = useParams<{ lang: string }>().lang;
  const t = translator(isLanguage(lang) ? lang : "am");
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col items-start justify-center gap-4 px-6 py-16">
      <h1 role="alert" className="bv-type-title1 text-fg">
        {t("events.ticket.loadError.title")}
      </h1>
      <p className="bv-type-body text-fg-muted">{t("events.tickets.loadError.body")}</p>
      <button type="button" onClick={reset} className={primaryClass}>
        {t("action.retry")}
      </button>
    </main>
  );
}
