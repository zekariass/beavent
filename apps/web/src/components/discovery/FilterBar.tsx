"use client";

import { usePathname, useRouter } from "next/navigation";
import { useTransition } from "react";
import { LANGUAGE_NAMES, isLanguage, type Language } from "@beavent/i18n";
import { pick, price } from "@beavent/venue";
import {
  activeFilterCount,
  AUDIENCES,
  PARTS,
  PRICE_CEILINGS_ETB,
  RATINGS,
  SORTS,
  toParams,
  withFilters,
  type Audience,
  type Filters,
  type Part,
  type Sort,
} from "@/lib/search-filters";
import { translator } from "@/lib/i18n";
import { SITE_LANGUAGES } from "@/lib/site-languages";

export interface AreaOption {
  code: string;
  nameI18n: Record<string, string>;
  name: string;
}

/**
 * The languages to choose from: the ones the site serves. A language that is no longer offered (an old link with
 * `language=om`) stays in the list while it is the chosen one, so the chip still shows what narrows the results.
 */
function languageChoices(chosen: string | undefined) {
  const codes: Language[] = [...SITE_LANGUAGES];
  if (chosen && isLanguage(chosen) && !codes.includes(chosen)) codes.push(chosen);
  return codes.map((l) => ({ value: l, label: LANGUAGE_NAMES[l] }));
}

const chip =
  "bv-type-label inline-flex min-h-12 shrink-0 cursor-pointer items-center rounded-full border px-4 focus-visible:outline-2 focus-visible:outline-focus";
const chipOff = "border-border-strong bg-surface-raised text-fg hover:border-primary";
const chipOn = "border-primary bg-primary-subtle text-fg";

/**
 * Sort and filters of the results (S-02) as one row of chips: each chip is a native choice (so it works with a
 * keyboard and a screen reader) that shows what is chosen and turns purple when it narrows the list. They apply as
 * soon as they change by changing the page's own URL, so a filtered list can be shared and the back button undoes the
 * last change. The row scrolls sideways on a phone.
 */
export function FilterBar({
  language,
  filters,
  areas,
  cityName,
}: {
  language: Language;
  filters: Filters;
  /** Offered on the search page; a category page in a given area leaves it out. */
  areas?: AreaOption[];
  cityName: string;
}) {
  const t = translator(language);
  const router = useRouter();
  const pathname = usePathname();
  const [pending, start] = useTransition();

  const apply = (patch: Partial<Filters>) => {
    const query = toParams(withFilters(filters, patch)).toString();
    start(() => router.replace(`${pathname}${query ? `?${query}` : ""}`, { scroll: false }));
  };
  const number = (value: string) => (value === "" ? undefined : Number(value));
  const text = (value: string) => (value === "" ? undefined : value);
  const count = activeFilterCount(filters) + (filters.area ? 1 : 0);
  const events = filters.scope === "events";
  const sorts = events
    ? (["RECOMMENDED", "SOONEST", "NEWEST"] as const)
    : SORTS.filter((s) => s !== "NEAREST" && s !== "TOP_RATED" && s !== "SOONEST");
  const defaultSort: Sort = events ? "SOONEST" : "RECOMMENDED";

  /** A choice chip: the first option is the chip's own name and means "not narrowed". */
  const choice = (
    label: string,
    value: string,
    onChange: (value: string) => void,
    options: { value: string; label: string }[],
    active: boolean,
  ) => (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={`${chip} ${active ? chipOn : chipOff}`}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
  const toggle = (label: string, on: boolean | undefined, change: (on: boolean) => void) => (
    <button
      type="button"
      aria-pressed={on === true}
      onClick={() => change(!on)}
      className={`${chip} ${on ? chipOn : chipOff}`}
    >
      {label}
    </button>
  );

  return (
    <div
      role="group"
      aria-label={t("filter.label")}
      aria-busy={pending}
      className="-mx-4 flex items-center gap-2 overflow-x-auto px-4 pb-1 sm:-mx-6 sm:px-6 lg:mx-0 lg:flex-wrap lg:overflow-visible lg:px-0"
    >
      {choice(
        t("filter.sort"),
        filters.sort ?? defaultSort,
        (v) => apply({ sort: v === defaultSort ? undefined : (v as Sort) }),
        sorts.map((s) => ({ value: s, label: `${t("filter.sort")}: ${t(`filter.sort.${s}`)}` })),
        false,
      )}
      {areas
        ? choice(
            t("search.where"),
            filters.area ?? "",
            (v) => apply({ area: text(v) }),
            [
              { value: "", label: t("search.allOf", { city: cityName }) },
              ...areas.map((a) => ({ value: a.code, label: pick(a.nameI18n, language) || a.name })),
            ],
            filters.area !== undefined,
          )
        : null}
      <label className={`${chip} gap-2 ${filters.date ? chipOn : chipOff}`}>
        <span className="text-fg-muted">{t("search.when")}</span>
        <input
          type="date"
          aria-label={t("search.when")}
          value={filters.date ?? ""}
          onChange={(e) =>
            apply({ date: text(e.target.value), part: e.target.value ? filters.part : undefined })
          }
          className="bg-transparent text-fg focus-visible:outline-none"
        />
      </label>
      {filters.date
        ? choice(
            t("search.anyPart"),
            filters.part ?? "",
            (v) => apply({ part: text(v) as Part | undefined }),
            [
              { value: "", label: t("search.anyPart") },
              ...PARTS.map((p) => ({
                value: p,
                label: t(`booking.time.${p.toLowerCase() as "morning" | "afternoon" | "evening"}`),
              })),
            ],
            filters.part !== undefined,
          )
        : null}
      {events ? null : (
        <>
          {choice(
            t("filter.price"),
            filters.maxPrice === undefined ? "" : String(filters.maxPrice),
            (v) => apply({ maxPrice: number(v) }),
            [
              { value: "", label: t("filter.price") },
              ...PRICE_CEILINGS_ETB.map((etb) => ({
                value: String(etb * 100),
                label: t("filter.price.under", { amount: price(etb * 100, "ETB", language) }),
              })),
            ],
            filters.maxPrice !== undefined,
          )}
          {choice(
            t("filter.rating"),
            filters.minRating === undefined ? "" : String(filters.minRating),
            (v) => apply({ minRating: number(v) }),
            [
              { value: "", label: t("filter.rating") },
              ...RATINGS.map((r) => ({
                value: String(r),
                label: t("filter.rating.from", { rating: r }),
              })),
            ],
            filters.minRating !== undefined,
          )}
          {toggle(t("filter.openNow"), filters.openNow, (on) =>
            apply({ openNow: on || undefined }),
          )}
          {toggle(t("filter.atHome"), filters.atHome, (on) => apply({ atHome: on || undefined }))}
          {choice(
            t("filter.for"),
            filters.audience ?? "",
            (v) => apply({ audience: text(v) as Audience | undefined }),
            [
              { value: "", label: t("filter.for") },
              ...AUDIENCES.map((a) => ({ value: a, label: t(`filter.for.${a}`) })),
            ],
            filters.audience !== undefined,
          )}
          {choice(
            t("filter.language"),
            filters.language ?? "",
            (v) => apply({ language: text(v) }),
            [{ value: "", label: t("filter.language") }, ...languageChoices(filters.language)],
            filters.language !== undefined,
          )}
        </>
      )}
      {count > 0 ? (
        <button
          type="button"
          onClick={() =>
            apply({
              area: undefined,
              date: undefined,
              part: undefined,
              maxPrice: undefined,
              minRating: undefined,
              openNow: undefined,
              atHome: undefined,
              audience: undefined,
              language: undefined,
            })
          }
          className="bv-type-label inline-flex min-h-12 shrink-0 items-center px-2 text-primary hover:text-primary-pressed focus-visible:outline-2 focus-visible:outline-focus"
        >
          {t("filter.clear")}
        </button>
      ) : null}
    </div>
  );
}
