import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { TicketList, splitTickets } from "@/components/events/TicketList";
import { primaryClass, secondaryClass } from "@/components/events/ui";
import { SiteHeader } from "@/components/SiteHeader";
import { publicApi } from "@/lib/customer/session";
import { guestKeyOf } from "@/lib/events/orders";
import { routeLanguage, translator } from "@/lib/i18n";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/**
 * The tickets of a guest's order: opened with the key kept in an httpOnly cookie on this browser (set at checkout, or
 * by the link texted with the tickets), never with anything in the address.
 */
export default async function GuestTicketsPage({
  params,
}: PageProps<"/[lang]/tickets/order/[orderId]/tickets">) {
  await connection();
  const { lang, orderId } = await params;
  const language = routeLanguage(lang);
  const t = translator(language);
  const key = await guestKeyOf(orderId);
  const result = key
    ? await publicApi(language).GET("/v1/public/event-orders/{orderId}/tickets", {
        params: { path: { orderId }, header: { "X-Order-Key": key } },
      })
    : null;
  if (result && !result.data && result.response.status !== 404) {
    throw new Error(`guest tickets: ${result.response.status}`);
  }
  const items = result?.data?.items ?? null;
  const upcoming = items ? splitTickets(items, false) : [];
  const past = items ? splitTickets(items, true) : [];

  return (
    <div className="flex min-h-full flex-1 flex-col">
      <SiteHeader language={language} path={`/tickets/order/${orderId}/tickets`} />
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-6 sm:px-6">
        {items ? (
          <>
            <h1 className="bv-type-title1 text-fg">{t("events.tickets.title")}</h1>
            <TicketList
              language={language}
              tickets={[...upcoming, ...past]}
              href={(ticket) => `/${language}/tickets/order/${orderId}/tickets/${ticket.id}`}
            />
            <p className="bv-type-caption text-fg-muted">{t("events.tickets.guest.note")}</p>
            <Link
              href={`/${language}/tickets/order/${orderId}`}
              className={`${secondaryClass} self-start`}
            >
              {t("events.order.signIn")}
            </Link>
          </>
        ) : (
          <section className="flex flex-col gap-3">
            <h1 className="bv-type-title1 text-fg">{t("events.tickets.guest.error.title")}</h1>
            <p className="bv-type-body text-fg-muted">{t("events.tickets.guest.error.body")}</p>
            <Link href={`/${language}/account/tickets`} className={`${primaryClass} self-start`}>
              {t("events.tickets.title")}
            </Link>
          </section>
        )}
      </main>
    </div>
  );
}
