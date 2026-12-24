"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { Wordmark } from "@/components/Wordmark";
import { primaryClass, secondaryClass } from "@/components/events/ui";
import { translator } from "@/lib/i18n";
import { isSiteLanguage } from "@/lib/site-languages";

/**
 * A page of the public site (landing, event, venue, search, account, help) failed to render: say so in the visitor's
 * language, offer a retry that fetches the page again, and a way home. Pages with their own `error.tsx` keep it.
 */
export default function SiteError({ retry }: { error: unknown; retry: () => void }) {
  const lang = useParams<{ lang: string }>().lang;
  const language = isSiteLanguage(lang) ? lang : "am";
  const t = translator(language);
  return (
    <>
      <header className="border-b border-border bg-background">
        <div className="bv-container flex min-h-16 items-center lg:min-h-20">
          <Wordmark href={`/${language}`} label={t("app.name")} />
        </div>
      </header>
      <main className="bv-column flex max-w-3xl flex-1 flex-col items-start justify-center gap-4 py-16">
        <h1 role="alert" className="bv-type-title1 text-fg">
          {t("site.error.title")}
        </h1>
        <p className="bv-type-body max-w-prose text-fg-muted">{t("site.error.body")}</p>
        <div className="flex flex-wrap gap-3">
          <button type="button" onClick={() => retry()} className={primaryClass}>
            {t("action.retry")}
          </button>
          <Link href={`/${language}`} className={secondaryClass}>
            {t("site.error.home")}
          </Link>
        </div>
      </main>
    </>
  );
}
