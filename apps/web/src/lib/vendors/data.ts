// Server-only: what the event-services pages read from the API. The calls themselves are shared with the consumer app
// (`@beavent/venue/vendors-api`); this adds the web's clients, the market's city and areas, and the address of a category.
import { slugOf } from "@beavent/venue";
import {
  fetchBooking,
  fetchBookings,
  fetchCategoryPreviews,
  fetchRequest,
  fetchRequestsWithAnswers,
  fetchVendor,
  fetchVendorCategories,
  HttpError,
  searchVendors,
  type CategoryPreview,
  type VendorFilters,
} from "@beavent/venue/vendors-api";
import type {
  VendorBooking,
  VendorCategory,
  VendorCard,
  VendorDetail,
  QuoteRequest,
} from "@beavent/venue/vendors";
import { customerApi, publicApi } from "@/lib/customer/session";
import { loadCity, type AdminArea } from "@/lib/discovery";

export { HttpError };
export type {
  CategoryPreview,
  VendorBooking,
  VendorCard,
  VendorCategory,
  VendorDetail,
  QuoteRequest,
};

/** The kinds of event service, in the order the platform set. Throws when the API cannot be reached. */
export const loadVendorCategories = (language: string): Promise<VendorCategory[]> =>
  fetchVendorCategories(publicApi(language));

/** The category an address names (`photo-video` is `PHOTO_VIDEO`), or `undefined`. */
export const categoryBySlug = (
  categories: VendorCategory[],
  slug: string,
): VendorCategory | undefined => categories.find((c) => slugOf(c.code) === slug);

/** Each category with how many vendors it has and what it costs from (the directory page). */
export const loadCategoryPreviews = (language: string): Promise<CategoryPreview[]> =>
  fetchCategoryPreviews(publicApi(language));

/** What the list of a category is narrowed by, as read from the address: the area is its code, not its id. */
export interface ListFilters {
  date?: string;
  guests?: number;
  /** An area's code (`BOLE`). */
  area?: string;
}

/** The sub-city a code names, among the city's areas. */
export const areaByCode = (areas: AdminArea[], code: string | undefined): AdminArea | undefined =>
  code ? areas.find((a) => a.code === code) : undefined;

/** The API's filters for the list's: the area as an id. */
export const apiFilters = (filters: ListFilters, areas: AdminArea[]): VendorFilters => ({
  date: filters.date,
  guests: filters.guests,
  area: areaByCode(areas, filters.area)?.id,
});

/** A page of the vendors of a category. */
export const loadVendors = (
  language: string,
  category: string,
  filters: ListFilters,
  areas: AdminArea[],
  options: { cursor?: string; limit?: number } = {},
): Promise<{ items: VendorCard[]; next?: string }> =>
  searchVendors(
    publicApi(language),
    category,
    apiFilters(filters, areas),
    options.cursor,
    options.limit,
  );

/** A vendor, or `null` when it is not listed (any other failure throws, for the page's error boundary). */
export async function loadVendor(
  language: string,
  vendorId: string,
  date?: string,
): Promise<VendorDetail | null> {
  try {
    return await fetchVendor(publicApi(language), vendorId, date);
  } catch (error) {
    if (error instanceof HttpError && (error.status === 404 || error.status === 400)) return null;
    throw error;
  }
}

/** The city and its sub-cities, for the area choice. */
export const loadAreas = (): Promise<{ city: AdminArea; areas: AdminArea[] }> => loadCity();

/** What the signed-in person's pages read: `null` when nobody is signed in or the session ended. */
export async function withCustomer<T>(
  language: string,
  read: (api: NonNullable<Awaited<ReturnType<typeof customerApi>>>) => Promise<T>,
): Promise<{ signedIn: false } | { signedIn: true; value: T } | { signedIn: true; error: number }> {
  const api = await customerApi(language);
  if (!api) return { signedIn: false };
  try {
    return { signedIn: true, value: await read(api) };
  } catch (error) {
    if (error instanceof HttpError && error.status === 401) return { signedIn: false };
    return { signedIn: true, error: error instanceof HttpError ? error.status : 0 };
  }
}

export const readRequests = fetchRequestsWithAnswers;
export const readRequest = fetchRequest;
export const readBookings = fetchBookings;
export const readBooking = fetchBooking;

/** What the address says about the list's filters, keeping only what makes sense (a real day, a count, a known area). */
export function parseListFilters(
  query: Record<string, string | string[] | undefined>,
  areas: AdminArea[],
): ListFilters {
  const one = (key: string) => {
    const value = query[key];
    return Array.isArray(value) ? value[0] : value;
  };
  const date = one("date");
  const guests = Number(one("guests"));
  const area = one("area");
  return {
    date: date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : undefined,
    guests: Number.isInteger(guests) && guests >= 1 && guests <= 100000 ? guests : undefined,
    area: area && areas.some((a) => a.code === area) ? area : undefined,
  };
}
