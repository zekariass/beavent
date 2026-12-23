import type { Language } from "@beavent/i18n";
import { pick } from "@beavent/venue";
import { Icon } from "@/components/Icon";
import type { AdminArea } from "@/lib/discovery";
import type { Filters } from "@/lib/search-filters";
import { translator } from "@/lib/i18n";
import { toParams } from "@/lib/search-filters";

const focus = "focus-visible:outline-2 focus-visible:outline-focus";

/**
 * What · Where · When (C-1, C-2 on the web): a plain form that opens the results page, so it works before any script
 * loads. On the landing page it is the search panel with Beauty / Events tabs; on the results page (`compact`) it is
 * one quiet field, because Where and When are live filters there.
 */
export function SearchBar({
  language,
  filters,
  city,
  areas,
  compact = false,
}: {
  language: Language;
  filters: Filters;
  city: AdminArea;
  areas: AdminArea[];
  /** Words only (the results page); the other filters ride along unchanged. */
  compact?: boolean;
}) {
  const t = translator(language);
  const action = `/${language}/search`;

  if (compact) {
    return (
      <form action={action} method="get" role="search" className="w-full max-w-xl">
        <label className="flex min-h-14 items-center gap-3 rounded-xl bg-surface px-4 focus-within:outline-2 focus-within:outline-focus">
          <Icon name="search" className="text-fg-muted" />
          <span className="sr-only">{t("search.what")}</span>
          <input
            type="search"
            name="q"
            defaultValue={filters.q ?? ""}
            placeholder={t("search.whatPlaceholder")}
            autoComplete="off"
            maxLength={100}
            className="bv-type-body min-w-0 flex-1 bg-transparent text-fg placeholder:text-fg-muted focus-visible:outline-none"
          />
          <button
            type="submit"
            className={`bv-type-label inline-flex min-h-12 items-center rounded-md px-2 text-primary hover:text-primary-pressed ${focus}`}
          >
            {t("search.submit")}
          </button>
        </label>
        {[...toParams({ ...filters, q: undefined }).entries()].map(([name, value]) => (
          <input key={name} type="hidden" name={name} value={value} />
        ))}
      </form>
    );
  }

  const field =
    "flex min-h-14 min-w-0 flex-1 items-center gap-2.5 px-3 py-2 md:border-e md:border-border md:last:border-e-0";
  const label = "bv-type-caption text-fg-muted";
  const input =
    "bv-type-body w-full min-w-0 bg-transparent text-fg placeholder:text-fg placeholder:opacity-100 focus-visible:outline-none";
  return (
    <form
      action={action}
      method="get"
      role="search"
      className="w-full overflow-hidden rounded-xl bg-surface-raised shadow-raised"
    >
      <fieldset className="flex gap-6 border-b border-border px-5">
        <legend className="sr-only">{t("search.scope.label")}</legend>
        {(["places", "events"] as const).map((scope) => (
          <label key={scope} className="cursor-pointer">
            <input
              type="radio"
              name="scope"
              value={scope === "events" ? "events" : "places"}
              defaultChecked={(filters.scope ?? "places") === scope}
              className="peer sr-only"
            />
            <span
              className={`bv-type-label -mb-px inline-flex min-h-12 items-center border-b-2 border-transparent text-fg-muted peer-checked:border-primary peer-checked:text-fg peer-focus-visible:outline-2 peer-focus-visible:outline-focus`}
            >
              {t(`search.scope.${scope}`)}
            </span>
          </label>
        ))}
      </fieldset>
      <div className="flex flex-col gap-1 p-2 md:flex-row md:items-center">
        <label className={field}>
          <Icon name="search" className="text-fg-muted" />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className={label}>{t("search.what")}</span>
            <input
              type="search"
              name="q"
              defaultValue={filters.q ?? ""}
              placeholder={t("search.whatPlaceholder")}
              autoComplete="off"
              maxLength={100}
              className={input}
            />
          </span>
        </label>
        <label className={`${field} hidden md:flex`}>
          <Icon name="mapPin" className="text-fg-muted" />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className={label}>{t("search.where")}</span>
            <select name="area" defaultValue={filters.area ?? ""} className={input}>
              <option value="">
                {t("search.allOf", { city: pick(city.nameI18n ?? {}, language) || city.name })}
              </option>
              {areas.map((area) => (
                <option key={area.id} value={area.code ?? area.id}>
                  {pick(area.nameI18n ?? {}, language) || area.name}
                </option>
              ))}
            </select>
          </span>
        </label>
        <label className={`${field} hidden md:flex`}>
          <Icon name="calendar" className="text-fg-muted" />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className={label}>{t("search.when")}</span>
            <input type="date" name="date" defaultValue={filters.date ?? ""} className={input} />
          </span>
        </label>
        <button
          type="submit"
          className={`bv-type-label inline-flex min-h-13 shrink-0 items-center justify-center rounded-md bg-brand-gradient px-6 text-on-gradient hover:brightness-110 ${focus}`}
        >
          {t("search.submit")}
        </button>
      </div>
    </form>
  );
}
