"use client";

import type { Language } from "@beavent/i18n";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Notice, secondaryClass } from "@/components/events/ui";
import { translator } from "@/lib/i18n";

/**
 * The tickets could not be loaded (rate limit, server error, network): the tickets area stays, says so, and asks the
 * server for the page again. Replaces what used to be a section that silently disappeared.
 */
export function TicketsLoadError({ language }: { language: Language }) {
  const t = translator(language);
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <section
      id="tickets"
      aria-labelledby="tickets-title"
      className="flex scroll-mt-4 flex-col gap-3 rounded-xl bg-surface-raised p-5 shadow-raised sm:p-6"
    >
      <h2 id="tickets-title" className="bv-type-title1 text-fg">
        {t("event.tickets")}
      </h2>
      <Notice tone="danger" alert>
        <span>{t("event.tickets.loadError")}</span>
        <button
          type="button"
          className={secondaryClass}
          disabled={pending}
          onClick={() => start(() => router.refresh())}
        >
          {pending ? t("events.checkout.working") : t("action.retry")}
        </button>
      </Notice>
    </section>
  );
}
