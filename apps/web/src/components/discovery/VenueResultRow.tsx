import Link from "next/link";
import type { Language } from "@beavent/i18n";
import {
  menuLinePrice,
  distanceText,
  nextAvailableText,
  pick,
  resultHref,
  resultPrice,
  type SearchItem,
} from "@beavent/venue";
import { formatDuration } from "@beavent/i18n";
import { PlaceImage } from "@/components/discovery/PlaceImage";
import { RatingInline } from "@/components/reviews/Stars";
import { SaveButton } from "@/components/discovery/SaveButton";
import { translator } from "@/lib/i18n";

/**
 * One place in a result list (S-02 VenueResultRow): photo, name, area and distance, the next free time, and up to three
 * services that match what was searched, each leading straight into booking it. Rows with dividers, not cards (DD9).
 */
export function VenueResultRow({
  item,
  language,
  save,
}: {
  item: SearchItem;
  language: Language;
  /** Shows the heart: whether the person is signed in and has saved this place. */
  save?: { signedIn: boolean; saved: boolean };
}) {
  const t = translator(language);
  const href = `/${language}${resultHref(item)}`;
  const next = nextAvailableText(item, language, t);
  const price = item.menu.length === 0 ? resultPrice(item, language, t) : null;
  const more = item.serviceCount - item.menu.length;
  const focus = "focus-visible:outline-2 focus-visible:outline-focus";
  return (
    <li className="flex gap-4 border-b border-border py-5">
      <Link href={href} tabIndex={-1} aria-hidden="true" className="shrink-0">
        <PlaceImage
          url={item.imageUrl}
          variants={item.imageVariants}
          name={item.title}
          className="h-24 w-28 rounded-lg sm:h-[7.5rem] sm:w-40"
        />
      </Link>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-start justify-between gap-2">
          <Link
            href={href}
            className={`bv-type-title2 line-clamp-2 text-fg hover:text-primary ${focus}`}
          >
            {item.title}
          </Link>
          {save && item.locationId ? (
            <SaveButton
              language={language}
              locationId={item.locationId}
              name={item.title}
              saved={save.saved}
              signedIn={save.signedIn}
              className="relative -mt-3 -me-3 shrink-0"
            />
          ) : null}
        </div>
        {/* Landmark first: how people in Addis Ababa find a place. */}
        <p className="bv-type-body text-fg-muted">
          {[item.landmark, pick(item.area, language)].filter(Boolean).join(", ")}
          {item.distanceMeters === undefined
            ? ""
            : ` · ${distanceText(item.distanceMeters, language, t)}`}
        </p>
        <RatingInline average={item.ratingAvg} count={item.ratingCount} language={language} />
        <p className="bv-type-caption text-fg-muted">{pick(item.category, language)}</p>
        {next ? <p className="bv-type-body text-fg">{next}</p> : null}
        {price ? <p className="bv-type-body text-fg">{price}</p> : null}
        {item.menu.length > 0 ? (
          <ul className="mt-1 flex flex-col">
            {item.menu.map((line) => (
              <li key={line.serviceId}>
                <Link
                  href={`/${language}/b/${item.businessSlug}/${item.locationSlug}/book?service=${line.serviceId}`}
                  className={`flex min-h-12 items-center justify-between gap-3 rounded-md py-1 hover:text-primary ${focus}`}
                >
                  <span className="flex min-w-0 flex-col">
                    <span className="bv-type-label text-fg">{pick(line.name, language)}</span>
                    <span className="bv-type-caption text-fg-muted">
                      {formatDuration(line.durationMinutes, t)}
                    </span>
                  </span>
                  <span className="bv-type-label shrink-0 font-medium text-fg">
                    {menuLinePrice(line, item.currency ?? "ETB", language, t)}
                  </span>
                </Link>
              </li>
            ))}
            {more > 0 ? (
              <li>
                <Link
                  href={`${href}#services`}
                  className={`bv-type-label inline-flex min-h-12 items-center text-primary hover:text-primary-pressed ${focus}`}
                >
                  {t("results.seeAllServices", { count: item.serviceCount })}
                </Link>
              </li>
            ) : null}
          </ul>
        ) : null}
      </div>
    </li>
  );
}
