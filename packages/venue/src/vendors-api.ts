// The vendor endpoints the consumer app and the web read (docs/11-event-vendors.md §8), as functions that return data or
// throw. Nothing here knows about React: the app wraps them in hooks, the web calls them from server components.
import type { ApiClient, Problem, Schemas } from "@beavent/api-client";

import type {
  Money,
  QuoteRequest,
  QuoteRequestRow,
  VendorBooking,
  VendorCard,
  VendorCategory,
  VendorDetail,
} from "./vendors.ts";

/** The server answered, with a status: a refusal, as opposed to no answer at all (offline). */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly problem?: Problem,
  ) {
    super(problem?.detail ?? `HTTP ${status}`);
  }
}

async function need<T>(
  call: Promise<{ data?: T; error?: unknown; response: Response }>,
): Promise<T> {
  const { data, error, response } = await call;
  if (data === undefined) throw new HttpError(response.status, error as Problem | undefined);
  return data;
}

/** No answer from the server at all (the phone is offline), as opposed to a refusal. */
export const isOffline = (error: unknown): boolean => !(error instanceof HttpError);

export const fetchVendorCategories = (api: ApiClient): Promise<VendorCategory[]> =>
  need(api.GET("/v1/public/vendor-categories")).then((r) => r.items);

export interface VendorFilters {
  date?: string;
  guests?: number;
  /** An administrative area id. */
  area?: string;
}

export const searchVendors = (
  api: ApiClient,
  category: string,
  filters: VendorFilters,
  cursor?: string,
  limit = 20,
): Promise<{ items: VendorCard[]; next?: string }> =>
  need(
    api.GET("/v1/public/vendors", {
      params: { query: { category, ...filters, cursor, limit } },
    }),
  ).then((page) => ({ items: page.items, next: page.page.nextCursor ?? undefined }));

/** What V-01 shows for a category: how many vendors, a photo and the lowest "from" price. */
export interface CategoryPreview {
  category: VendorCategory;
  /** Vendors found on the first page; `more` says there are further pages (so "20+"). */
  count: number;
  more: boolean;
  coverUrl?: string;
  from?: { money: Money; pricing: Schemas["Pricing"] | undefined };
}

/**
 * The categories with what the screen needs. The categories endpoint carries no counts, photos or prices yet (recorded
 * gap), so each category's first page of vendors is read; a category that fails to load is shown empty rather than
 * failing the screen.
 */
export async function fetchCategoryPreviews(
  api: ApiClient,
  area?: string,
): Promise<CategoryPreview[]> {
  const categories = await fetchVendorCategories(api);
  return Promise.all(
    categories.map(async (category): Promise<CategoryPreview> => {
      try {
        const page = await searchVendors(api, category.code, { area }, undefined, 20);
        const priced = page.items.filter((v) => v.fromPrice);
        const cheapest = priced.sort(
          (a, b) => a.fromPrice!.amountMinor - b.fromPrice!.amountMinor,
        )[0];
        return {
          category,
          count: page.items.length,
          more: page.next !== undefined,
          coverUrl: page.items.find((v) => v.coverUrl)?.coverUrl,
          from: cheapest
            ? { money: cheapest.fromPrice!, pricing: cheapest.fromPricing }
            : undefined,
        };
      } catch {
        return { category, count: 0, more: false };
      }
    }),
  );
}

export const fetchVendor = (
  api: ApiClient,
  vendorId: string,
  date?: string,
): Promise<VendorDetail> =>
  need(
    api.GET("/v1/public/vendors/{vendorId}", {
      params: { path: { vendorId }, query: date ? { date } : {} },
    }),
  );

export const fetchRequest = (api: ApiClient, requestId: string): Promise<QuoteRequest> =>
  need(api.GET("/v1/me/quote-requests/{requestId}", { params: { path: { requestId } } }));

export const fetchRequestRows = (api: ApiClient): Promise<QuoteRequestRow[]> =>
  need(api.GET("/v1/me/quote-requests", { params: { query: { limit: 50 } } })).then((r) => r.items);

/**
 * Every request of the person with its answers. The list has counts only, so the requests still being decided are read
 * one by one (recorded gap: the list should carry the vendors).
 */
export async function fetchRequestsWithAnswers(api: ApiClient): Promise<QuoteRequest[]> {
  const rows = await fetchRequestRows(api);
  return Promise.all(rows.slice(0, 20).map((row) => fetchRequest(api, row.id)));
}

export const fetchBookings = (api: ApiClient): Promise<VendorBooking[]> =>
  need(api.GET("/v1/me/vendor-bookings", { params: { query: { limit: 50 } } })).then(
    (r) => r.items,
  );

export const fetchBooking = (api: ApiClient, bookingId: string): Promise<VendorBooking> =>
  need(api.GET("/v1/me/vendor-bookings/{bookingId}", { params: { path: { bookingId } } }));
