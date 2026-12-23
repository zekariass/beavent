// The vendor endpoints the consumer app uses (docs/11-event-vendors.md §8), as functions that return data or throw.
import type { ApiClient, Problem, Schemas } from "@beavent/api-client";
import { useApp } from "@beavent/native";
import { useCallback, useEffect, useRef, useState } from "react";

import type {
  Money,
  QuoteRequest,
  QuoteRequestRow,
  VendorBooking,
  VendorCard,
  VendorCategory,
  VendorDetail,
} from "./model";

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

export type Resource<T> =
  | { status: "loading" }
  | {
      status: "ready";
      data: T;
      /** When it was read (ms), so "has it expired" is not decided during render. */ at: number;
    }
  | { status: "error"; offline: boolean; notFound: boolean };

/**
 * Loads something when the screen mounts and again on `reload()`: loading (skeleton), ready, or an error that says
 * whether the phone is offline or the thing is gone. `enabled` false keeps it idle (signed out).
 */
export function useResource<T>(
  load: (api: ApiClient) => Promise<T>,
  deps: readonly unknown[],
  enabled = true,
): { state: Resource<T>; reload: () => void; set: (data: T) => void } {
  const { api } = useApp();
  const [state, setState] = useState<Resource<T>>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const loader = useRef(load);
  useEffect(() => {
    loader.current = load;
  });
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void attempt;
    loader
      .current(api)
      .then((data) => !cancelled && setState({ status: "ready", data, at: Date.now() }))
      .catch(
        (error: unknown) =>
          !cancelled &&
          setState((was) =>
            // Keep what is on screen when only a refresh failed.
            was.status === "ready"
              ? was
              : {
                  status: "error",
                  offline: isOffline(error),
                  notFound: error instanceof HttpError && error.status === 404,
                },
          ),
      );
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, attempt, enabled, ...deps]);
  const reload = useCallback(() => {
    setState({ status: "loading" });
    setAttempt((n) => n + 1);
  }, []);
  const set = useCallback((data: T) => setState({ status: "ready", data, at: Date.now() }), []);
  return { state, reload, set };
}
