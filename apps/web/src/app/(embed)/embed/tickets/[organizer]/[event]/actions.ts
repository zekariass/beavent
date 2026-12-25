"use server";

import type { OrderBody } from "@/components/events/TicketPicker";
import { problemCode, problemMessage, publicApi } from "@/lib/customer/session";
import type { EventOrder } from "@/lib/events/actions";

// The ticket widget works where third-party cookies are blocked, so nothing here reads or writes a cookie. The price,
// the access code and the phone code are the same public calls (with the same limits) as the event page of the site
// (`lib/events/actions.ts`); only the order differs: a guest order's key comes back to the widget, which keeps it in
// memory, instead of going into an httpOnly cookie. The key then opens, pays and checks only that one order.

const ORDER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ORDER_KEY = /^[A-Za-z0-9_-]{20,100}$/;

type Failure = { ok: false; code?: string; reason?: string; message: string };

const fail = (language: string, error: unknown): Failure => ({
  ok: false,
  code: problemCode(error),
  message: problemMessage(error, language),
  reason: (error as { reason?: string } | null | undefined)?.reason,
});

const BAD_KEY: Failure = { ok: false, code: "UNAUTHENTICATED", message: "" };

/** Where to send the buyer to pay: only a web address, never anything a link could run. */
const safePayUrl = (url: string | null | undefined): string | null =>
  url && /^https?:\/\//i.test(url) ? url : null;

async function startPayment(
  language: string,
  orderId: string,
  key: string,
): Promise<string | null> {
  const { data } = await publicApi(language).POST("/v1/public/event-orders/{orderId}/payment", {
    params: { path: { orderId }, header: { "X-Order-Key": key } },
    body: { language },
  });
  return safePayUrl(data?.redirectUrl);
}

/**
 * A guest order with the phone code, as the site does it, but the key is handed back instead of stored. A paid order's
 * payment is started right away so the widget can show the provider's page as a link (it opens in a new tab: a payment
 * page may refuse to be framed, and a pop-up opened after an await would be blocked).
 */
export async function placeEmbeddedOrder(
  language: string,
  organizer: string,
  event: string,
  input: OrderBody & { name: string; challengeId: string; code: string },
): Promise<{ ok: true; order: EventOrder; accessKey: string; payUrl: string | null } | Failure> {
  const { data, error } = await publicApi(language).POST(
    "/v1/public/events/{organizerSlug}/{eventSlug}/guest-orders",
    {
      params: { path: { organizerSlug: organizer, eventSlug: event } },
      body: {
        name: input.name.trim(),
        challengeId: input.challengeId,
        code: input.code.trim(),
        occurrenceId: input.occurrenceId,
        items: input.items,
        ...(input.promoCode?.trim() ? { promoCode: input.promoCode.trim() } : {}),
        ...(input.accessCode?.trim() ? { accessCode: input.accessCode.trim() } : {}),
        ...(input.extras?.length ? { extras: input.extras } : {}),
        ...(input.holders?.length ? { holders: input.holders } : {}),
        ...(input.answers?.length ? { answers: input.answers } : {}),
        ...(input.marketingWording
          ? { marketingAgreement: { agreed: true, wording: input.marketingWording } }
          : {}),
      },
    },
  );
  if (!data) return fail(language, error);
  const payUrl =
    data.order.status === "PENDING_PAYMENT"
      ? await startPayment(language, data.order.id, data.accessKey).catch(() => null)
      : null;
  return { ok: true, order: data.order, accessKey: data.accessKey, payUrl };
}

/** Where the payment stands now (the buyer came back from the provider, or is waiting). */
export async function checkEmbeddedPayment(
  language: string,
  orderId: string,
  key: string,
): Promise<{ ok: true; order: EventOrder } | Failure> {
  if (!ORDER_ID.test(orderId) || !ORDER_KEY.test(key)) return BAD_KEY;
  const { data, error } = await publicApi(language).POST(
    "/v1/public/event-orders/{orderId}/payment/check",
    { params: { path: { orderId }, header: { "X-Order-Key": key } } },
  );
  if (!data) return fail(language, error);
  return { ok: true, order: data };
}

/** The provider's page again, for an order still waiting for payment whose first start did not give one. */
export async function restartEmbeddedPayment(
  language: string,
  orderId: string,
  key: string,
): Promise<{ ok: true; payUrl: string | null } | Failure> {
  if (!ORDER_ID.test(orderId) || !ORDER_KEY.test(key)) return BAD_KEY;
  try {
    return { ok: true, payUrl: await startPayment(language, orderId, key) };
  } catch (error) {
    return fail(language, error);
  }
}
