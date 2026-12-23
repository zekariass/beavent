import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { PhoneSignIn } from "@/components/customer/PhoneSignIn";
import { RetryButton } from "@/components/customer/RetryButton";
import { TicketList, splitTickets } from "@/components/events/TicketList";
import { Icon } from "@/components/Icon";
import { SiteHeader } from "@/components/SiteHeader";
import { customerApi } from "@/lib/customer/session";
import { routeLanguage, translator } from "@/lib/i18n";

export const metadata: Metadata = { robots: { index: false, follow: false } };

const tab = (active: boolean) =>
  `bv-type-label inline-flex min-h-12 items-center justify-center rounded-full border px-4 focus-visible:outline-2 focus-visible:outline-focus ${
    active
      ? "border-primary bg-primary-subtle text-fg"
      : "border-border-strong bg-surface-raised text-fg hover:border-primary"
  }`;

/**
 * The ticket wallet: the tickets the person holds, upcoming first, and the tickets other people have offered them
 * (E-12/E-13). Each opens its ticket page, where the QR code is.
 */
export default async function TicketsPage({
  params,
  searchParams,
}: PageProps<"/[lang]/account/tickets">) {
  await connection();
  const language = routeLanguage((await params).lang);
  const t = translator(language);
  const past = (await searchParams).tab === "past";
  const api = await customerApi(language);
  const result = api ? await api.GET("/v1/me/tickets") : null;
  const signedIn = api != null && result?.response.status !== 401;
  const failed = signedIn && !result?.data;
  const offers =
    signedIn && !failed && api
      ? ((await api.GET("/v1/me/ticket-transfers")).data?.items ?? [])
      : [];
  const shown = splitTickets(result?.data?.items ?? [], past);

  return (
    <div className="flex min-h-full flex-1 flex-col">
      <SiteHeader language={language} path="/account/tickets" />
      <main className="bv-column max-w-4xl flex flex-1 flex-col gap-6 py-6">
        {signedIn ? <h1 className="bv-display-m">{t("events.tickets.title")}</h1> : null}
        {!signedIn ? (
          <section className="mx-auto flex w-full max-w-md flex-col gap-5 py-8">
            <h2 className="bv-display-m">{t("bookings.signedOut.title")}</h2>
            <p className="bv-type-body text-lg text-fg-muted">{t("bookings.signedOut.body")}</p>
            <PhoneSignIn language={language} />
          </section>
        ) : failed ? (
          <section className="flex flex-col gap-2">
            <p role="alert" className="bv-type-title2 text-fg">
              {t("events.tickets.loadError.title")}
            </p>
            <p className="bv-type-body text-fg-muted">{t("events.tickets.loadError.body")}</p>
            <RetryButton label={t("action.retry")} />
          </section>
        ) : (
          <>
            {offers.length > 0 ? (
              <section className="flex flex-col gap-2">
                <h2 className="bv-type-title1 text-fg">{t("events.tickets.offers")}</h2>
                <ul className="divide-y divide-border border-y border-border">
                  {offers.map((o) => (
                    <li key={o.id}>
                      <Link
                        href={`/${language}/tickets/transfer/${o.id}`}
                        className="flex min-h-16 items-center gap-3 py-3 focus-visible:outline-2 focus-visible:outline-focus"
                      >
                        <span
                          aria-hidden="true"
                          className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-primary-subtle text-primary"
                        >
                          <Icon name="gift" size={18} />
                        </span>
                        <span className="flex min-w-0 flex-1 flex-col gap-1">
                          <span className="bv-type-body text-fg">
                            {o.fromName
                              ? t("events.tickets.offers.from", { name: o.fromName })
                              : t("events.tickets.offers.someone")}
                          </span>
                          <span className="bv-type-caption text-fg-muted">{o.event.title}</span>
                        </span>
                        <span className="shrink-0 text-fg-muted">
                          <Icon name="chevronRight" size={18} />
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            <nav className="flex gap-2" aria-label={t("events.tickets.title")}>
              <Link
                href={`/${language}/account/tickets`}
                aria-current={!past ? "page" : undefined}
                className={tab(!past)}
              >
                {t("events.tickets.upcoming")}
              </Link>
              <Link
                href={`/${language}/account/tickets?tab=past`}
                aria-current={past ? "page" : undefined}
                className={tab(past)}
              >
                {t("events.tickets.past")}
              </Link>
            </nav>
            {shown.length === 0 ? (
              <div className="flex flex-col items-start gap-2">
                <p className="bv-type-title2 text-fg">
                  {past ? t("events.tickets.emptyPast") : t("events.tickets.emptyUpcoming")}
                </p>
                {!past ? (
                  <>
                    <p className="bv-type-body text-fg-muted">
                      {t("events.tickets.emptyUpcoming.body")}
                    </p>
                    <Link
                      href={`/${language}/search`}
                      className="bv-type-label inline-flex min-h-12 items-center justify-center rounded-md bg-brand-gradient px-5 text-on-gradient hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                    >
                      {t("events.tickets.browse")}
                    </Link>
                  </>
                ) : null}
              </div>
            ) : (
              <TicketList
                language={language}
                tickets={shown}
                href={(ticket) => `/${language}/account/tickets/${ticket.id}`}
              />
            )}
          </>
        )}
      </main>
    </div>
  );
}
