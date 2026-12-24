import type { ListFilters } from "@/lib/vendors/data";

/** The query of a set of filters (`date=2027-01-16&guests=150`): empty when nothing narrows the list. */
export function filterQuery(filters: ListFilters): string {
  const query = new URLSearchParams();
  if (filters.date) query.set("date", filters.date);
  if (filters.guests) query.set("guests", String(filters.guests));
  if (filters.area) query.set("area", filters.area);
  return query.toString();
}
