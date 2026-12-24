import Link from "next/link";
import type { Language } from "@beavent/i18n";
import { eventStartText, pick, resultHref, resultPrice, type SearchItem } from "@beavent/venue";
import { PlaceImage } from "@/components/discovery/PlaceImage";
import { searchTitle } from "@/lib/event-text";
import { translator } from "@/lib/i18n";

/**
 * An event in a grid (Event card, Rail): a 16:9 cover with a date badge (no uppercase month), the name, when in both
 * time conventions and where, and the all-in "from" price. `onBand` puts the text in white for the gradient band.
 */
export function EventCard({
  item,
  language,
  onBand = false,
}: {
  item: SearchItem;
  language: Language;
  onBand?: boolean;
}) {
  const t = translator(language);
  const title = searchTitle(item, language);
  const when =
    item.nextStartsAt && item.timezone
      ? eventStartText(item.nextStartsAt, item.timezone, language)
      : null;
  const where = [item.landmark, pick(item.area, language)].filter(Boolean).join(", ");
  const priceText = resultPrice(item, language, t);
  const start = item.nextStartsAt ? new Date(item.nextStartsAt) : null;
  const zone = item.timezone ?? "Africa/Addis_Ababa";
  const month = start
    ? new Intl.DateTimeFormat(language === "am" ? "am-ET" : "en", {
        month: "short",
        timeZone: zone,
      }).format(start)
    : "";
  const day = start
    ? new Intl.DateTimeFormat("en", { day: "numeric", timeZone: zone }).format(start)
    : "";
  const main = onBand ? "text-on-gradient" : "text-fg";
  const quiet = onBand ? "text-on-gradient" : "text-fg-muted";
  return (
    <li className="relative">
      <Link
        href={`/${language}${resultHref(item)}`}
        className="group flex flex-col gap-3 rounded-lg focus-visible:outline-2 focus-visible:outline-focus"
      >
        <span className="relative block">
          <PlaceImage
            url={item.imageUrl}
            variants={item.imageVariants}
            name={title}
            size="w960"
            className="aspect-video w-full rounded-lg"
          />
          {start ? (
            <span className="absolute start-2.5 top-2.5 flex flex-col items-center rounded-md bg-surface-raised px-2.5 py-1.5 text-fg shadow-raised">
              <span className="bv-type-caption text-primary">{month}</span>
              <span className="bv-type-title2">{day}</span>
            </span>
          ) : null}
        </span>
        <span className="flex flex-col gap-1">
          <span className={`bv-type-title2 line-clamp-2 group-hover:underline ${main}`}>
            {title}
          </span>
          {when ? <span className={`bv-type-caption ${quiet}`}>{when}</span> : null}
          {where ? <span className={`bv-type-caption ${quiet}`}>{where}</span> : null}
          {priceText ? <span className={`bv-type-label ${main}`}>{priceText}</span> : null}
        </span>
      </Link>
    </li>
  );
}
