import type { Metadata } from "next";
import { connection } from "next/server";
import { PhoneSignIn } from "@/components/customer/PhoneSignIn";
import { SiteHeader } from "@/components/SiteHeader";
import { EventResultRow } from "@/components/discovery/EventResultRow";
import { loadFollowedEvents, loadFollowing } from "@/lib/customer/saved";
import { routeLanguage, translator } from "@/lib/i18n";
import { FollowingRow } from "./FollowingRow";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/** The businesses the person follows, with a choice about hearing from each and a way to stop. */
export default async function FollowingPage({ params }: PageProps<"/[lang]/account/following">) {
  await connection();
  const language = routeLanguage((await params).lang);
  const t = translator(language);
  const { signedIn, items } = await loadFollowing(language);
  const events = signedIn && items.length > 0 ? await loadFollowedEvents(language) : [];
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <SiteHeader language={language} path="/account/following" />
      <main className="bv-column max-w-4xl flex flex-1 flex-col gap-6 pt-8 pb-12">
        <h1 className="bv-display-m">{t("following.title")}</h1>
        {!signedIn ? (
          <section className="flex flex-col items-start gap-3">
            <p className="bv-type-body max-w-prose text-fg-muted">{t("following.signedOut")}</p>
            <PhoneSignIn language={language} />
          </section>
        ) : items.length === 0 ? (
          <section className="flex flex-col items-start gap-2 py-6">
            <h2 className="bv-type-title2 text-fg">{t("following.empty.title")}</h2>
            <p className="bv-type-body max-w-prose text-fg-muted">{t("following.empty.body")}</p>
          </section>
        ) : (
          <>
            <section className="flex flex-col gap-2">
              <h2 className="bv-type-title2 text-fg">{t("following.events.title")}</h2>
              {events.length === 0 ? (
                <p className="bv-type-body text-fg-muted">{t("following.events.empty")}</p>
              ) : (
                <ul className="border-t border-border">
                  {events.map((item) => (
                    <EventResultRow key={item.id} item={item} language={language} />
                  ))}
                </ul>
              )}
            </section>
            <section className="flex flex-col gap-2">
              <h2 className="bv-type-title2 text-fg">{t("following.list.title")}</h2>
              <ul>
                {items.map((item) => (
                  <FollowingRow key={item.businessSlug} language={language} item={item} />
                ))}
              </ul>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
