import Link from "next/link";
import type { Language } from "@beavent/i18n";
import type { SearchItem } from "@beavent/venue";
import { VenueCard } from "@/components/discovery/VenueCard";
import { translator } from "@/lib/i18n";

/** A titled group of places on the home page: a grid of at most four, with "See all" (DD12: shown only with ≥ 3). */
export function Rail({
  title,
  subtitle,
  items,
  language,
  seeAllHref,
  save,
}: {
  title: string;
  subtitle?: string;
  items: SearchItem[];
  language: Language;
  seeAllHref: string;
  save?: { signedIn: boolean; ids: Set<string> };
}) {
  const t = translator(language);
  return (
    <section className="flex flex-col gap-6">
      <div className="flex items-end justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <h2 className="bv-display-m">{title}</h2>
          {subtitle ? <p className="bv-type-body text-fg-muted">{subtitle}</p> : null}
        </div>
        <Link
          href={seeAllHref}
          className="bv-type-label inline-flex min-h-12 shrink-0 items-center text-primary hover:text-primary-pressed focus-visible:outline-2 focus-visible:outline-focus"
        >
          {t("home.seeAllPlaces")}
        </Link>
      </div>
      <ul className="grid grid-cols-2 gap-x-4 gap-y-8 lg:grid-cols-4 lg:gap-x-6">
        {items.slice(0, 4).map((item) => (
          <VenueCard
            key={item.id}
            item={item}
            language={language}
            save={
              save
                ? { signedIn: save.signedIn, saved: save.ids.has(item.locationId ?? "") }
                : undefined
            }
          />
        ))}
      </ul>
    </section>
  );
}
