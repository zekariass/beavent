"use server";

import type { ApiClient, Schemas } from "@beavent/api-client";
import { revalidatePath } from "next/cache";
import { customerApi } from "@/lib/customer/session";
import { loadAreas, loadVendors, type ListFilters, type VendorCard } from "@/lib/vendors/data";

/**
 * What a call to the API came to. `status` is the HTTP status of a refusal (401 means signed out) and 0 when the
 * server could not be reached; `problem` is the API's answer: the client turns both into a sentence in the reader's language (`problemMessage`).
 */
export type Outcome<T> = { ok: true; value: T } | { ok: false; status: number; problem?: unknown };

async function run<T>(
  language: string,
  call: (api: ApiClient) => Promise<{ data?: T; error?: unknown; response: Response }>,
): Promise<Outcome<T>> {
  const api = await customerApi(language);
  if (!api) return { ok: false, status: 401 };
  try {
    const { data, error, response } = await call(api);
    return data !== undefined
      ? { ok: true, value: data }
      : { ok: false, status: response.status, problem: error };
  } catch {
    return { ok: false, status: 0 };
  }
}

/** What changed in the account's event services: its lists and the pages the person came from. */
function changed(language: string) {
  revalidatePath(`/${language}/account/event-services`);
  revalidatePath(`/${language}/account/quote-requests`, "layout");
  revalidatePath(`/${language}/account/vendor-bookings`, "layout");
}

/** Sends a quote request to the chosen vendors (nothing is paid by asking). */
export async function sendQuoteRequest(
  language: string,
  body: Schemas["QuoteRequestInput"],
): Promise<Outcome<Schemas["QuoteRequest"]>> {
  const result = await run(language, (api) => api.POST("/v1/me/quote-requests", { body }));
  if (result.ok) changed(language);
  return result;
}

/** Adds vendors of the same kind to a request that is still open. */
export async function addVendorsToRequest(
  language: string,
  requestId: string,
  vendorIds: string[],
): Promise<Outcome<Schemas["QuoteRequest"]>> {
  const result = await run(language, (api) =>
    api.POST("/v1/me/quote-requests/{requestId}/vendors", {
      params: { path: { requestId } },
      body: { vendorIds },
    }),
  );
  if (result.ok) changed(language);
  return result;
}

export async function withdrawQuoteRequest(
  language: string,
  requestId: string,
): Promise<Outcome<Schemas["QuoteRequest"]>> {
  const result = await run(language, (api) =>
    api.POST("/v1/me/quote-requests/{requestId}/withdraw", { params: { path: { requestId } } }),
  );
  if (result.ok) changed(language);
  return result;
}

/** The request as it is now (after a refusal, to say why). */
export async function readQuoteRequest(
  language: string,
  requestId: string,
): Promise<Outcome<Schemas["QuoteRequest"]>> {
  return run(language, (api) =>
    api.GET("/v1/me/quote-requests/{requestId}", { params: { path: { requestId } } }),
  );
}

/**
 * Accepts a quote: the vendor's day is held and the deposit payment is started; the answer carries the payment
 * provider's page. Accepting the same quote again resumes the same payment.
 */
export async function acceptVendorQuote(
  language: string,
  quoteId: string,
): Promise<Outcome<Schemas["VendorAcceptance"]>> {
  const result = await run(language, (api) =>
    api.POST("/v1/me/quotes/{quoteId}/accept", {
      params: { path: { quoteId } },
      body: { language },
    }),
  );
  if (result.ok) changed(language);
  return result;
}

/** Asks the provider where the deposit stands, then returns the booking. */
export async function checkVendorPayment(
  language: string,
  bookingId: string,
): Promise<Outcome<Schemas["VendorBooking"]>> {
  const result = await run(language, (api) =>
    api.POST("/v1/me/vendor-bookings/{bookingId}/payment/check", {
      params: { path: { bookingId } },
    }),
  );
  if (result.ok && result.value.status !== "HELD") changed(language);
  return result;
}

export async function cancelVendorBooking(
  language: string,
  bookingId: string,
): Promise<Outcome<Schemas["VendorBooking"]>> {
  const result = await run(language, (api) =>
    api.POST("/v1/me/vendor-bookings/{bookingId}/cancel", {
      params: { path: { bookingId } },
      body: {},
    }),
  );
  if (result.ok) changed(language);
  return result;
}

/** A link to pay the rest online (nothing is charged by asking for it). */
export async function restPaymentLink(
  language: string,
  bookingId: string,
): Promise<Outcome<Schemas["VendorBalanceLink"]>> {
  return run(language, (api) =>
    api.POST("/v1/me/vendor-bookings/{bookingId}/balance-link", {
      params: { path: { bookingId } },
    }),
  );
}

/** Reviews a vendor after the event day (one review for each booking). */
export async function reviewVendorBooking(
  language: string,
  bookingId: string,
  rating: number,
  body: string,
): Promise<Outcome<Schemas["VendorReviewCreated"]>> {
  const result = await run(language, (api) =>
    api.POST("/v1/me/vendor-bookings/{bookingId}/review", {
      params: { path: { bookingId } },
      body: { rating, body: body.trim() || undefined },
    }),
  );
  if (result.ok) changed(language);
  return result;
}

/** "Show more" under the vendors of a category. */
export async function moreVendors(
  language: string,
  category: string,
  filters: ListFilters,
  cursor: string,
): Promise<{ items: VendorCard[]; next?: string } | null> {
  try {
    const { areas } = await loadAreas().catch(() => ({ areas: [] }));
    return await loadVendors(language, category, filters, areas, { cursor });
  } catch {
    return null;
  }
}

/** Other vendors of the same kind that fit the date and guests (and the area, by its code), to offer in the request form. */
export async function otherVendors(
  language: string,
  category: string,
  filters: ListFilters,
  excludeId: string,
): Promise<VendorCard[] | null> {
  try {
    const { areas } = await loadAreas().catch(() => ({ areas: [] }));
    const { items } = await loadVendors(language, category, filters, areas, {});
    return items.filter((v) => v.id !== excludeId).slice(0, 8);
  } catch {
    return null;
  }
}
