import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { TicketScreen } from "@/components/events/TicketScreen";
import { primaryClass } from "@/components/events/ui";
import { SiteHeader } from "@/components/SiteHeader";
import { publicApi } from "@/lib/customer/session";
import { guestKeyOf } from "@/lib/events/orders";
import { routeLanguage, translator } from "@/lib/i18n";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/** One ticket of a guest's order: the same page as an account's, opened with the order's key from the cookie. */
export default async function GuestTicketPage({
  params,
}: PageProps<"/[lang]/tickets/order/[orderId]/tickets/[ticketId]">) {
  await connection();
  const { lang, orderId, ticketId } = await params;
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
  const ticket = result?.data?.items.find((x) => x.id === ticketId) ?? null;
  const back = `/${language}/tickets/order/${orderId}/tickets`;

  return (
    <div className="flex min-h-full flex-1 flex-col">
      <SiteHeader language={language} path={`/tickets/order/${orderId}/tickets/${ticketId}`} />
      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-6 px-4 py-6 sm:px-6">
        {ticket ? (
          <TicketScreen language={language} ticket={ticket} mode="guest" backHref={back} />
        ) : (
          <section className="flex flex-col gap-3">
            <h1 className="bv-type-title1 text-fg">{t("events.tickets.guest.error.title")}</h1>
            <p className="bv-type-body text-fg-muted">{t("events.tickets.guest.error.body")}</p>
            <Link href={back} className={`${primaryClass} self-start`}>
              {t("events.tickets.title")}
            </Link>
          </section>
        )}
      </main>
    </div>
  );
}
