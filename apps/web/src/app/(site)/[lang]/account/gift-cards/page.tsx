import { defaultDisplayPreferences } from "@beavent/calendar";
import { giftCardRow, giftCardSections, type MyGiftCard } from "@beavent/venue/gift-cards";
import { calendarLanguage } from "@beavent/venue";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { PhoneSignIn } from "@/components/customer/PhoneSignIn";
import { Icon } from "@/components/Icon";
import { SiteHeader } from "@/components/SiteHeader";
import { customerApi } from "@/lib/customer/session";
import { routeLanguage, translator } from "@/lib/i18n";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/** Gift cards (Account): the cards the person bought or was sent, what is left and when each ends, in both calendars. */
export default async function GiftCardsPage({ params }: PageProps<"/[lang]/account/gift-cards">) {
  await connection();
  const language = routeLanguage((await params).lang);
  const t = translator(language);
  const api = await customerApi(language);
  const result = api ? await api.GET("/v1/me/gift-cards").catch(() => null) : null;
  // Signed out has no session at all; a session whose answer is not a list is an error to retry, not a sign-in.
  const signedIn = api != null && result?.response.status !== 401;
  const cards = result?.data?.items ?? null;
  const sections = cards ? giftCardSections(cards) : null;
  const prefs = defaultDisplayPreferences(calendarLanguage(language));

  const list = (items: MyGiftCard[]) => (
    <ul className="divide-y divide-border border-y border-border">
      {items.map((card) => {
        const row = giftCardRow(card, language, t, prefs);
        return (
          <li key={row.id}>
            <Link
              href={`/${language}/b/${row.business}${row.location ? `/${row.location}` : ""}`}
              className="flex min-h-16 items-center justify-between gap-4 py-3 focus-visible:outline-2 focus-visible:outline-focus"
            >
              <span className="flex min-w-0 flex-col gap-1">
                <span className="bv-type-body text-fg">{row.title}</span>
                {row.lines.map((line) => (
                  <span key={line} className="bv-type-caption text-fg-muted">
                    {line}
                  </span>
                ))}
              </span>
              <span className="flex shrink-0 items-center gap-2">
                <span
                  className={`bv-type-label tabular-nums ${row.amount ? "font-semibold text-fg" : "text-fg-muted"}`}
                >
                  {row.trailing}
                </span>
                <Icon name="chevronRight" size={18} />
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );

  return (
    <div className="flex min-h-full flex-1 flex-col">
      <SiteHeader language={language} path="/account/gift-cards" />
      <main className="bv-column max-w-4xl flex flex-1 flex-col gap-8 pt-8 pb-12">
        <h1 className="bv-display-m">{t("giftcards.title")}</h1>
        {!signedIn ? (
          <section className="flex max-w-md flex-col items-start gap-3">
            <p className="bv-type-body text-fg-muted">{t("myGiftCards.signedOut")}</p>
            <PhoneSignIn language={language} />
          </section>
        ) : !sections ? (
          <section role="alert" className="flex flex-col items-start gap-3">
            <p className="bv-type-title2 text-fg">{t("myGiftCards.error")}</p>
            <Link
              href={`/${language}/account/gift-cards`}
              className="bv-type-label inline-flex min-h-12 items-center rounded-lg border border-border-strong px-4 text-fg hover:border-primary focus-visible:outline-2 focus-visible:outline-focus"
            >
              {t("action.retry")}
            </Link>
          </section>
        ) : cards!.length === 0 ? (
          <section className="flex flex-col gap-2 py-4">
            <h2 className="bv-type-title2 text-fg">{t("myGiftCards.empty.title")}</h2>
            <p className="bv-type-body max-w-prose text-fg-muted">{t("myGiftCards.empty.body")}</p>
          </section>
        ) : (
          <>
            {sections.usable.length > 0 ? (
              <section className="flex flex-col gap-2">
                <h2 className="bv-type-title2 text-fg">{t("myGiftCards.usable")}</h2>
                <p className="bv-type-body max-w-prose text-fg-muted">{t("myGiftCards.useHint")}</p>
                {list(sections.usable)}
              </section>
            ) : null}
            {sections.waiting.length > 0 ? (
              <section className="flex flex-col gap-2">
                <h2 className="bv-type-title2 text-fg">{t("myGiftCards.waiting")}</h2>
                {list(sections.waiting)}
              </section>
            ) : null}
            {sections.sent.length > 0 ? (
              <section className="flex flex-col gap-2">
                <h2 className="bv-type-title2 text-fg">{t("myGiftCards.sent")}</h2>
                {list(sections.sent)}
              </section>
            ) : null}
            {sections.ended.length > 0 ? (
              <section className="flex flex-col gap-2">
                <h2 className="bv-type-title2 text-fg">{t("myGiftCards.ended")}</h2>
                {list(sections.ended)}
              </section>
            ) : null}
          </>
        )}
      </main>
    </div>
  );
}
