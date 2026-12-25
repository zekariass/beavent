"use server";

import type { Schemas } from "@beavent/api-client";
import { revalidatePath } from "next/cache";
import type { Result } from "@/lib/customer/actions";
import { customerApi, problemCode, problemMessage, publicApi } from "@/lib/customer/session";
import { phoneFrom } from "@/lib/phone";
import { forgetGuestKeys, guestKeyOf, guestOrderIds, rememberGuestKey } from "@/lib/events/orders";

export type EventQuote = Schemas["EventQuote"];
export type EventOrder = Schemas["EventOrder"];
/** Whose order it is: the signed-in person's, or a guest's (opened with the key kept on this browser). */
export type OrderMode = "me" | "guest";
export type CheckoutHolder = Schemas["CheckoutHolder"];
export type CheckoutAnswer = Schemas["CheckoutAnswer"];
export type CheckoutExtra = Schemas["CheckoutExtra"];
export interface TicketChoice {
  ticketTypeId: string;
  quantity: number;
  amountMinor?: number;
}

const fail = (
  language: string,
  error: unknown,
): { ok: false; code?: string; message: string; reason?: string } => ({
  ok: false,
  code: problemCode(error),
  message: problemMessage(error, language),
  reason: (error as { reason?: string } | null | undefined)?.reason,
});

/** The all-in price of the tickets chosen. Public; nothing is reserved. */
export async function quoteTickets(
  language: string,
  organizer: string,
  event: string,
  input: {
    occurrenceId: string;
    items: TicketChoice[];
    promoCode?: string;
    accessCode?: string;
    extras?: CheckoutExtra[];
    /** The person's open waitlist offer, whose held tickets the order buys. */
    waitlistOfferId?: string;
  },
): Promise<Result<EventQuote>> {
  const { data, error } = await publicApi(language).POST(
    "/v1/public/events/{organizerSlug}/{eventSlug}/quote",
    {
      params: { path: { organizerSlug: organizer, eventSlug: event } },
      body: {
        occurrenceId: input.occurrenceId,
        items: input.items,
        ...(input.promoCode?.trim() ? { promoCode: input.promoCode.trim() } : {}),
        ...(input.accessCode?.trim() ? { accessCode: input.accessCode.trim() } : {}),
        ...(input.extras?.length ? { extras: input.extras } : {}),
        ...(input.waitlistOfferId ? { waitlistOfferId: input.waitlistOfferId } : {}),
      },
    },
  );
  if (!data) return fail(language, error);
  return { ok: true, value: data };
}

/** A signed-in person's order. A free order comes back confirmed; any other waits for payment. */
export async function placeMemberOrder(
  language: string,
  organizer: string,
  event: string,
  input: {
    occurrenceId: string;
    items: TicketChoice[];
    promoCode?: string;
    accessCode?: string;
    extras?: CheckoutExtra[];
    holders?: CheckoutHolder[];
    answers?: CheckoutAnswer[];
    /** The wording of the box, when the buyer ticked "send me news and offers". */
    marketingWording?: string;
    /** The person's open waitlist offer, whose held tickets the order buys. */
    waitlistOfferId?: string;
  },
): Promise<Result<EventOrder>> {
  const api = await customerApi(language);
  if (!api) return { ok: false, code: "UNAUTHENTICATED", message: "" };
  const { data, error } = await api.POST("/v1/me/event-orders", {
    body: {
      organizerSlug: organizer,
      eventSlug: event,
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
      ...(input.waitlistOfferId ? { waitlistOfferId: input.waitlistOfferId } : {}),
    },
  });
  if (!data) return fail(language, error);
  return { ok: true, value: data };
}

/** Step 1 of buying without an account: a code to the phone (purpose GUEST_CHECKOUT). */
export async function sendGuestCode(
  language: string,
  rawPhone: string,
): Promise<Result<{ challengeId: string; phone: string }>> {
  const typed = phoneFrom(language, rawPhone);
  if (!typed.ok) return typed;
  const phone = typed.phone;
  const { data, error } = await publicApi(language).POST("/v1/auth/otp/request", {
    body: {
      phone,
      purpose: "GUEST_CHECKOUT",
      channel: "SMS",
      clientApp: "WEB_MARKETPLACE",
      language,
    },
  });
  if (!data) return fail(language, error);
  return { ok: true, value: { challengeId: data.challengeId, phone } };
}

/** Step 2: the order, with the code; its key goes into an httpOnly cookie, never into the URL or the page. */
export async function placeGuestOrder(
  language: string,
  organizer: string,
  event: string,
  input: {
    occurrenceId: string;
    items: TicketChoice[];
    promoCode?: string;
    accessCode?: string;
    extras?: CheckoutExtra[];
    holders?: CheckoutHolder[];
    answers?: CheckoutAnswer[];
    marketingWording?: string;
    name: string;
    challengeId: string;
    code: string;
  },
): Promise<Result<EventOrder>> {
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
  await rememberGuestKey(data.order.id, data.accessKey);
  return { ok: true, value: data.order };
}

/** A client for the order, by whose it is. Guests need the key kept on this browser. */
async function orderApi(language: string, mode: OrderMode, orderId: string) {
  if (mode === "me") {
    const api = await customerApi(language);
    return api ? ({ mode, api } as const) : null;
  }
  const key = await guestKeyOf(orderId);
  return key ? ({ mode, api: publicApi(language), key } as const) : null;
}

/** The order as it stands now. */
export async function loadOrder(
  language: string,
  mode: OrderMode,
  orderId: string,
): Promise<Result<EventOrder>> {
  const who = await orderApi(language, mode, orderId);
  if (!who) return { ok: false, code: "UNAUTHENTICATED", message: "" };
  const { data, error } =
    who.mode === "me"
      ? await who.api.GET("/v1/me/event-orders/{orderId}", { params: { path: { orderId } } })
      : await who.api.GET("/v1/public/event-orders/{orderId}", {
          params: { path: { orderId }, header: { "X-Order-Key": who.key } },
        });
  if (!data) return fail(language, error);
  return { ok: true, value: data };
}

/** Starts (or resumes) the online payment: the provider's page to send the person to. */
export async function startOrderPayment(
  language: string,
  mode: OrderMode,
  orderId: string,
): Promise<Result<Schemas["PaymentStart"]>> {
  const who = await orderApi(language, mode, orderId);
  if (!who) return { ok: false, code: "UNAUTHENTICATED", message: "" };
  const { data, error } =
    who.mode === "me"
      ? await who.api.POST("/v1/me/event-orders/{orderId}/payment", {
          params: { path: { orderId } },
          body: { language },
        })
      : await who.api.POST("/v1/public/event-orders/{orderId}/payment", {
          params: { path: { orderId }, header: { "X-Order-Key": who.key } },
          body: { language },
        });
  if (!data) return fail(language, error);
  return { ok: true, value: data };
}

/** Asks the provider where the payment stands (the person came back, or is waiting), then returns the order. */
export async function checkOrderPayment(
  language: string,
  mode: OrderMode,
  orderId: string,
): Promise<Result<EventOrder>> {
  const who = await orderApi(language, mode, orderId);
  if (!who) return { ok: false, code: "UNAUTHENTICATED", message: "" };
  const { data, error } =
    who.mode === "me"
      ? await who.api.POST("/v1/me/event-orders/{orderId}/payment/check", {
          params: { path: { orderId } },
        })
      : await who.api.POST("/v1/public/event-orders/{orderId}/payment/check", {
          params: { path: { orderId }, header: { "X-Order-Key": who.key } },
        });
  if (!data) return fail(language, error);
  return { ok: true, value: data };
}

/** Lets go of an order that is not paid: the tickets go back on sale. */
export async function cancelOrder(
  language: string,
  mode: OrderMode,
  orderId: string,
): Promise<Result<EventOrder>> {
  const who = await orderApi(language, mode, orderId);
  if (!who) return { ok: false, code: "UNAUTHENTICATED", message: "" };
  const { data, error } =
    who.mode === "me"
      ? await who.api.POST("/v1/me/event-orders/{orderId}/cancel", {
          params: { path: { orderId } },
        })
      : await who.api.POST("/v1/public/event-orders/{orderId}/cancel", {
          params: { path: { orderId }, header: { "X-Order-Key": who.key } },
        });
  if (!data) return fail(language, error);
  return { ok: true, value: data };
}

/**
 * The holder of a postponed event's order asks for the whole order back (the tickets then stop working). A signed-in
 * buyer asks with the session, a guest with the key kept on this browser. `409` once the organizer's time to ask has
 * passed (or the order cannot be refunded); asking again changes nothing.
 */
export async function askPostponementRefund(
  language: string,
  mode: OrderMode,
  orderId: string,
): Promise<Result<Schemas["PostponementRefund"]>> {
  const who = await orderApi(language, mode, orderId);
  if (!who) return { ok: false, code: "UNAUTHENTICATED", message: "" };
  const { data, error } =
    who.mode === "me"
      ? await who.api.POST("/v1/me/event-orders/{orderId}/postponement-refund", {
          params: { path: { orderId } },
        })
      : await who.api.POST("/v1/public/event-orders/{orderId}/postponement-refund", {
          params: { path: { orderId }, header: { "X-Order-Key": who.key } },
        });
  if (!data) return fail(language, error);
  revalidatePath(`/${language}/tickets/order/${orderId}`);
  return { ok: true, value: data };
}

/** After signing in: a code to the phone the guest orders were bought with (purpose CLAIM_GUEST_ORDERS). */
export async function sendClaimCode(
  language: string,
  rawPhone: string,
): Promise<Result<{ challengeId: string; phone: string }>> {
  const api = await customerApi(language);
  if (!api) return { ok: false, code: "UNAUTHENTICATED", message: "" };
  const typed = phoneFrom(language, rawPhone);
  if (!typed.ok) return typed;
  const phone = typed.phone;
  const { data, error } = await api.POST("/v1/auth/otp/request", {
    body: {
      phone,
      purpose: "CLAIM_GUEST_ORDERS",
      channel: "SMS",
      clientApp: "WEB_MARKETPLACE",
      language,
    },
  });
  if (!data) return fail(language, error);
  return { ok: true, value: { challengeId: data.challengeId, phone } };
}

/** Moves every guest order of the number into the account; the keys on this browser are then no longer needed. */
export async function claimGuestOrders(
  language: string,
  challengeId: string,
  code: string,
): Promise<Result<{ claimed: number; orderIds: string[] }>> {
  const api = await customerApi(language);
  if (!api) return { ok: false, code: "UNAUTHENTICATED", message: "" };
  const { data, error } = await api.POST("/v1/me/event-orders/claim", {
    body: { challengeId, code: code.trim() },
  });
  if (!data) return fail(language, error);
  const orderIds = data.orders.map((o) => o.id);
  // The keys of every order this browser holds stop working once claimed: forget the ones that were.
  const held = new Set(await guestOrderIds());
  await forgetGuestKeys(orderIds.filter((id) => held.has(id)));
  revalidatePath(`/${language}/tickets`, "layout");
  return { ok: true, value: { claimed: data.claimed, orderIds } };
}

/**
 * The ticket list with an access code typed: the hidden ticket types it unlocks come back marked `unlocked`. A code that
 * does not work comes back as not valid and nothing more.
 */
export async function unlockTickets(
  language: string,
  organizer: string,
  event: string,
  occurrenceId: string,
  code: string,
): Promise<Result<Schemas["TicketOptions"]>> {
  const { data, error } = await publicApi(language).GET(
    "/v1/public/events/{organizerSlug}/{eventSlug}/tickets",
    {
      params: {
        path: { organizerSlug: organizer, eventSlug: event },
        query: { occurrenceId },
        header: { "X-Access-Code": code.trim() },
      },
      cache: "no-store",
    },
  );
  if (!data) return fail(language, error);
  return { ok: true, value: data };
}
