import type { Metadata } from "next";
import { connection } from "next/server";
import { PhoneSignIn } from "@/components/customer/PhoneSignIn";
import { EventStateBanner } from "@/components/events/EventStateBanner";
import { OrderStatus } from "@/components/events/OrderStatus";
import { PostponedChoice } from "@/components/events/PostponedChoice";
import { SiteHeader } from "@/components/SiteHeader";
import { customerApi } from "@/lib/customer/session";
import { holderEventState } from "@/lib/events/holder-state";
import { guestKeyOf } from "@/lib/events/orders";
import { routeLanguage, translator } from "@/lib/i18n";
import { publicApi } from "@/lib/customer/session";
import type { EventOrder } from "@/lib/events/actions";

export const metadata: Metadata = { robots: { index: false, follow: false } };

const OUTCOMES = ["success", "cancel", "error", "pay-error"] as const;

/**
 * A ticket order, and where the payment provider sends the buyer back to (`?result=`; it is never proof, the page
 * asks Beavent). A signed-in person's order opens with their session; a guest's with the key kept in a cookie on the
 * browser that bought it (never in the address). Anyone else is asked to sign in.
 */
export default async function OrderPage({
  params,
  searchParams,
}: PageProps<"/[lang]/tickets/order/[orderId]">) {
  await connection();
  const { lang, orderId } = await params;
  const { result } = await searchParams;
  const language = routeLanguage(lang);
  const t = translator(language);
  const outcome = OUTCOMES.find((o) => o === result) ?? "pending";

  let found: { order: EventOrder; mode: "me" | "guest" } | null = null;
  const api = await customerApi(language);
  let signedIn = api !== null;
  if (api) {
    const { data, response } = await api.GET("/v1/me/event-orders/{orderId}", {
      params: { path: { orderId } },
    });
    if (data) found = { order: data, mode: "me" };
    else if (response.status === 401) signedIn = false;
    else if (response.status !== 404) throw new Error(`order: ${response.status}`);
  }
  const key = found ? null : await guestKeyOf(orderId);
  if (!found && key) {
    const { data, response } = await publicApi(language).GET("/v1/public/event-orders/{orderId}", {
      params: { path: { orderId }, header: { "X-Order-Key": key } },
    });
    if (data) found = { order: data, mode: "guest" };
    else if (response.status !== 404) throw new Error(`order: ${response.status}`);
  }

  // The event may have been cancelled or postponed since the order was placed: the holder is told here (frames EV3, EV4).
  const order = found?.order;
  const standing =
    order?.event && ["CONFIRMED", "COMPLETED", "CANCELLED"].includes(order.status)
      ? await holderEventState(order.event.organizerSlug, order.event.eventSlug)
      : null;
  const paid = (order?.totalMinor ?? 0) > 0;
  const refunded =
    order?.paymentStatus === "REFUNDED" || order?.paymentStatus === "PARTIALLY_REFUNDED";

  return (
    <div className="flex min-h-full flex-1 flex-col">
      <SiteHeader language={language} path={`/tickets/order/${orderId}`} />
      <main className="bv-column flex flex-1 flex-col gap-6 py-8">
        {found && order?.event && standing && standing.state !== "open" ? (
          <EventStateBanner
            language={language}
            state={standing.state}
            timezone={order.event.timezone}
            newStartsAt={standing.newStartsAt}
            paid={paid}
          >
            {standing.state === "postponed" &&
            standing.refundOpen &&
            paid &&
            !refunded &&
            order.status !== "CANCELLED" ? (
              <PostponedChoice language={language} mode={found.mode} orderId={order.id} />
            ) : null}
          </EventStateBanner>
        ) : null}
        {found && paid && refunded && standing && standing.state !== "open" ? (
          <p className="bv-type-body text-fg-muted">{t("web.order.refunded")}</p>
        ) : null}
        {found ? (
          <OrderStatus
            language={language}
            initial={found.order}
            mode={found.mode}
            outcome={outcome}
            signedIn={signedIn}
            eventCancelled={standing?.state === "cancelled"}
          />
        ) : (
          <section className="flex flex-col gap-3">
            <h1 className="bv-display-m">{t("events.order.unreachable.title")}</h1>
            <p className="bv-type-body text-fg-muted">{t("events.order.unreachable.body")}</p>
            {signedIn ? null : <PhoneSignIn language={language} />}
          </section>
        )}
      </main>
    </div>
  );
}
