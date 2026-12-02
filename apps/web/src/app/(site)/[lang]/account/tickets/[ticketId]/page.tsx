import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { PhoneSignIn } from "@/components/customer/PhoneSignIn";
import { TicketScreen } from "@/components/events/TicketScreen";
import { primaryClass } from "@/components/events/ui";
import { SiteHeader } from "@/components/SiteHeader";
import { customerApi } from "@/lib/customer/session";
import { routeLanguage, translator } from "@/lib/i18n";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/** One ticket of the signed-in person (E-11): the code to show at the door and what can be done with the ticket. */
export default async function TicketPage({
  params,
}: PageProps<"/[lang]/account/tickets/[ticketId]">) {
  await connection();
  const { lang, ticketId } = await params;
  const language = routeLanguage(lang);
  const t = translator(language);
  const api = await customerApi(language);
  const result = api
    ? await api.GET("/v1/me/tickets/{ticketId}", { params: { path: { ticketId } } })
    : null;
  if (result && !result.data && result.response.status !== 404 && result.response.status !== 401) {
    throw new Error(`ticket: ${result.response.status}`);
  }
  const ticket = result?.data ?? null;
  const signedIn = api != null && result?.response.status !== 401;

  return (
    <div className="flex min-h-full flex-1 flex-col">
      <SiteHeader language={language} path={`/account/tickets/${ticketId}`} />
      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-6 px-4 py-6 sm:px-6">
        {ticket ? (
          <TicketScreen
            language={language}
            ticket={ticket}
            mode="me"
            backHref={`/${language}/account/tickets`}
          />
        ) : (
          <section className="flex flex-col gap-3">
            <h1 className="bv-type-title1 text-fg">
              {signedIn ? t("events.ticket.unreachable.title") : t("events.tickets.signedOut")}
            </h1>
            {signedIn ? (
              <>
                <p className="bv-type-body text-fg-muted">{t("events.ticket.unreachable.body")}</p>
                <Link
                  href={`/${language}/account/tickets`}
                  className={`${primaryClass} self-start`}
                >
                  {t("events.tickets.title")}
                </Link>
              </>
            ) : (
              <PhoneSignIn language={language} />
            )}
          </section>
        )}
      </main>
    </div>
  );
}
