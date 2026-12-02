import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { PhoneSignIn } from "@/components/customer/PhoneSignIn";
import { InboxList } from "@/components/customer/InboxList";
import { RetryButton } from "@/components/customer/RetryButton";
import { SiteHeader } from "@/components/SiteHeader";
import { loadInbox } from "@/lib/customer/inbox";
import { routeLanguage, translator } from "@/lib/i18n";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/** Inbox: every message the person was sent about their bookings, newest first (plan 8.4). */
export default async function InboxPage({ params }: PageProps<"/[lang]/account/inbox">) {
  await connection();
  const language = routeLanguage((await params).lang);
  const t = translator(language);
  const inbox = await loadInbox(language);
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <SiteHeader language={language} path="/account/inbox" />
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 pb-12 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="bv-type-title1 text-fg">{t("inbox.title")}</h1>
          {inbox.state === "ok" ? (
            <Link
              href={`/${language}/account/notifications`}
              className="bv-type-label inline-flex min-h-12 items-center text-primary hover:text-primary-pressed focus-visible:outline-2 focus-visible:outline-focus"
            >
              {t("inbox.settings")}
            </Link>
          ) : null}
        </div>
        {inbox.state === "signedOut" ? (
          <section className="flex flex-col items-start gap-3">
            <p className="bv-type-body max-w-prose text-fg-muted">{t("inbox.signedOut")}</p>
            <PhoneSignIn language={language} />
          </section>
        ) : inbox.state === "error" ? (
          <section role="alert" className="flex flex-col items-start gap-2 py-6">
            <h2 className="bv-type-title2 text-fg">{t("inbox.error.title")}</h2>
            <p className="bv-type-body max-w-prose text-fg-muted">{t("inbox.error.body")}</p>
            <RetryButton label={t("action.retry")} />
          </section>
        ) : (
          <InboxList language={language} initial={inbox.page} />
        )}
      </main>
    </div>
  );
}
