"use server";

import type { Schemas } from "@beavent/api-client";
import { revalidatePath } from "next/cache";
import type { Result } from "@/lib/customer/actions";
import { customerApi, problemCode, problemMessage, publicApi } from "@/lib/customer/session";
import { phoneFrom } from "@/lib/phone";
import { guestKeyOf, rememberGuestKey } from "@/lib/events/orders";

export type Ticket = Schemas["Ticket"];
export type TicketTransfer = Schemas["TicketTransfer"];
/** Whose ticket it is: the signed-in person's, or a guest's (opened with the key kept on this browser). */
export type TicketMode = "me" | "guest";

const fail = (language: string, error: unknown): { ok: false; code?: string; message: string } => ({
  ok: false,
  code: problemCode(error),
  message: problemMessage(error, language),
});

/**
 * The refusal of an offer. Sending a ticket to oneself is told apart here, where the API's own sentence is at hand, so
 * the page can show its translated sentence for it (`reason` TRANSFER_TO_SELF).
 */
const failOffer = (language: string, error: unknown) => {
  const refused = fail(language, error);
  const detail = (error as { detail?: string } | null | undefined)?.detail ?? "";
  return refused.code === "CONSTRAINT_VIOLATION" && /yourself/i.test(detail)
    ? { ...refused, message: "", reason: "TRANSFER_TO_SELF" }
    : refused;
};

const NOT_SIGNED_IN = { ok: false, code: "UNAUTHENTICATED", message: "" } as const;

/** How a person typed where the ticket goes: a phone number (with or without the country code) or an address. */
export type Destination = { phone: string } | { email: string };

/**
 * Offers a ticket to someone else. A guest sends it with the key of the order kept on this browser; the offer's link
 * and its code go to the recipient in a message, never back here.
 */
export async function offerTicket(
  language: string,
  mode: TicketMode,
  ticket: { id: string; orderId: string },
  to: Destination,
): Promise<Result<TicketTransfer>> {
  const phone = "phone" in to ? phoneFrom(language, to.phone) : null;
  if (phone && !phone.ok) return phone;
  const body = {
    ...(phone?.ok ? { phone: phone.phone } : { email: "email" in to ? to.email.trim() : "" }),
    language: language === "am" ? ("am" as const) : ("en" as const),
  };
  if (mode === "me") {
    const api = await customerApi(language);
    if (!api) return NOT_SIGNED_IN;
    const { data, error } = await api.POST("/v1/me/tickets/{ticketId}/transfers", {
      params: { path: { ticketId: ticket.id } },
      body,
    });
    if (!data) return failOffer(language, error);
    return { ok: true, value: data };
  }
  const key = await guestKeyOf(ticket.orderId);
  if (!key) return NOT_SIGNED_IN;
  const { data, error } = await publicApi(language).POST(
    "/v1/public/event-orders/{orderId}/tickets/{ticketId}/transfers",
    {
      params: {
        path: { orderId: ticket.orderId, ticketId: ticket.id },
        header: { "X-Order-Key": key },
      },
      body,
    },
  );
  if (!data) return failOffer(language, error);
  return { ok: true, value: data };
}

/** The sender takes an offer back. */
export async function cancelTransfer(
  language: string,
  mode: TicketMode,
  orderId: string,
  transferId: string,
): Promise<Result<TicketTransfer>> {
  if (mode === "me") {
    const api = await customerApi(language);
    if (!api) return NOT_SIGNED_IN;
    const { data, error } = await api.POST("/v1/me/ticket-transfers/{transferId}/cancel", {
      params: { path: { transferId } },
    });
    if (!data) return fail(language, error);
    return { ok: true, value: data };
  }
  const key = await guestKeyOf(orderId);
  if (!key) return NOT_SIGNED_IN;
  const { data, error } = await publicApi(language).POST(
    "/v1/public/event-orders/{orderId}/ticket-transfers/{transferId}/cancel",
    { params: { path: { orderId, transferId }, header: { "X-Order-Key": key } } },
  );
  if (!data) return fail(language, error);
  return { ok: true, value: data };
}

/** One offer, for the person it names or who holds the link's code (`code` comes from the part after `#`). */
export async function loadTransfer(
  language: string,
  transferId: string,
  code: string | null,
): Promise<Result<TicketTransfer>> {
  const api = await customerApi(language);
  if (!api) return NOT_SIGNED_IN;
  const { data, error } = await api.GET("/v1/me/ticket-transfers/{transferId}", {
    params: { path: { transferId }, header: code ? { "X-Transfer-Code": code } : {} },
  });
  if (!data) return fail(language, error);
  return { ok: true, value: data };
}

/** Accepts the ticket: it becomes the person's, with a new code. */
export async function acceptTransfer(
  language: string,
  transferId: string,
  code: string | null,
): Promise<Result<Ticket>> {
  const api = await customerApi(language);
  if (!api) return NOT_SIGNED_IN;
  const { data, error } = await api.POST("/v1/me/ticket-transfers/{transferId}/accept", {
    params: { path: { transferId } },
    body: code ? { code } : {},
  });
  if (!data) return fail(language, error);
  revalidatePath(`/${language}/account/tickets`, "layout");
  return { ok: true, value: data };
}

export async function declineTransfer(
  language: string,
  transferId: string,
  code: string | null,
): Promise<Result<TicketTransfer>> {
  const api = await customerApi(language);
  if (!api) return NOT_SIGNED_IN;
  const { data, error } = await api.POST("/v1/me/ticket-transfers/{transferId}/decline", {
    params: { path: { transferId } },
    body: code ? { code } : {},
  });
  if (!data) return fail(language, error);
  return { ok: true, value: data };
}

/**
 * The link texted to a guest carries a key to the order after `#` (a browser never sends that part anywhere, so it is in
 * no log). The page trades it here for the same httpOnly cookie that checkout sets; the key is checked first so a wrong
 * link leaves nothing behind.
 */
export async function openTicketLink(
  language: string,
  orderId: string,
  key: string,
): Promise<Result<{ orderId: string }>> {
  if (!/^[0-9a-f-]{36}$/.test(orderId) || !/^[A-Za-z0-9_-]{20,100}$/.test(key)) {
    return { ok: false, code: "NOT_FOUND", message: "" };
  }
  const { data, error } = await publicApi(language).GET("/v1/public/event-orders/{orderId}", {
    params: { path: { orderId }, header: { "X-Order-Key": key } },
  });
  if (!data) return fail(language, error);
  await rememberGuestKey(orderId, key);
  return { ok: true, value: { orderId } };
}
