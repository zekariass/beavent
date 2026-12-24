"use client";

import { usePathname, useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";
import type { Language } from "@beavent/i18n";
import { pick } from "@beavent/venue";
import { translator } from "@/lib/i18n";
import type { ListFilters } from "@/lib/vendors/data";

export interface AreaChoice {
  code: string;
  name: string;
  nameI18n: Record<string, string>;
}

const chip =
  "bv-type-label inline-flex min-h-12 shrink-0 cursor-pointer items-center rounded-full border px-4 focus-visible:outline-2 focus-visible:outline-focus";
const chipOff = "border-border-strong bg-surface-raised text-fg hover:border-primary";
const chipOn = "border-primary bg-primary-subtle text-fg";

/** The query of a set of filters (`date=2027-01-16&guests=150`): empty when nothing narrows the list. */
export function filterQuery(filters: ListFilters): string {
  const query = new URLSearchParams();
  if (filters.date) query.set("date", filters.date);
  if (filters.guests) query.set("guests", String(filters.guests));
  if (filters.area) query.set("area", filters.area);
  return query.toString();
}

/**
 * The date, the number of guests and the area narrow the list, as chips like the search's: each one applies as soon as it
 * changes by changing the page's own address, so a filtered list can be shared and the back button undoes the last change.
 */
export function VendorFilters({
  language,
  filters,
  areas,
  cityName,
  today,
}: {
  language: Language;
  filters: ListFilters;
  areas: AreaChoice[];
  cityName: string;
  /** The market's today (`YYYY-MM-DD`): earlier days cannot be chosen. */
  today: string;
}) {
  const t = translator(language);
  const router = useRouter();
  const pathname = usePathname();
  const [pending, start] = useTransition();
  const [guests, setGuests] = useState(filters.guests ? String(filters.guests) : "");

  const apply = (patch: Partial<ListFilters>) => {
    const query = filterQuery({ ...filters, ...patch });
    start(() => router.replace(`${pathname}${query ? `?${query}` : ""}`, { scroll: false }));
  };
  const applyGuests = () => {
    const n = Number(guests.replace(/[,\s]/g, ""));
    const next = Number.isInteger(n) && n >= 1 && n <= 100000 ? n : undefined;
    if (next !== filters.guests) apply({ guests: next });
    if (next === undefined) setGuests("");
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    applyGuests();
  };

  return (
    <div
      role="group"
      aria-label={t("vendorsWeb.filter.label")}
      aria-busy={pending}
      className="-mx-4 flex items-center gap-2 overflow-x-auto px-4 pb-1 sm:-mx-6 sm:px-6 lg:mx-0 lg:flex-wrap lg:overflow-visible lg:px-0"
    >
      <label className={`${chip} gap-2 ${filters.date ? chipOn : chipOff}`}>
        <span className="text-fg-muted">{t("eventServices.filter.date")}</span>
        <input
          type="date"
          aria-label={t("eventServices.sheet.date")}
          min={today}
          value={filters.date ?? ""}
          onChange={(e) => apply({ date: e.target.value || undefined })}
          className="bg-transparent text-fg focus-visible:outline-none"
        />
      </label>
      <form onSubmit={submit} className="contents">
        <label className={`${chip} gap-2 ${filters.guests ? chipOn : chipOff}`}>
          <span className="text-fg-muted">{t("eventServices.filter.guests")}</span>
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={100000}
            aria-label={t("eventServices.sheet.guests")}
            value={guests}
            onChange={(e) => setGuests(e.target.value)}
            onBlur={applyGuests}
            className="w-20 bg-transparent text-fg focus-visible:outline-none"
          />
        </label>
      </form>
      {areas.length > 0 ? (
        <select
          aria-label={t("eventServices.filter.area")}
          value={filters.area ?? ""}
          onChange={(e) => apply({ area: e.target.value || undefined })}
          className={`${chip} ${filters.area ? chipOn : chipOff}`}
        >
          <option value="">{t("search.allOf", { city: cityName })}</option>
          {areas.map((a) => (
            <option key={a.code} value={a.code}>
              {pick(a.nameI18n, language) || a.name}
            </option>
          ))}
        </select>
      ) : null}
    </div>
  );
}
