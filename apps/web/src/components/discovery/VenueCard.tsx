import Link from "next/link";
import type { Language } from "@beavent/i18n";
import { nextAvailableText, resultHref, type SearchItem, pick } from "@beavent/venue";
import { PlaceImage } from "@/components/discovery/PlaceImage";
import { RatingInline } from "@/components/reviews/Stars";
import { SaveButton } from "@/components/discovery/SaveButton";
import { translator } from "@/lib/i18n";

/**
 * A place in a grid (Venue card, Rail): image-led and tappable, so a card with no border and no box (DD9). The photo
 * has a 14 px radius and the heart sits on it; under it the name and rating, then where it is and the next free time.
 */
export function VenueCard({
  item,
  language,
  save,
  extra,
  action,
}: {
  item: SearchItem;
  language: Language;
  save?: { signedIn: boolean; saved: boolean };
  /** A line under the card's own (S-01 "Last: Box braids · with Hana"). */
  extra?: string;
  /** A button-like link under the card ("Book again"). */
  action?: { href: string; label: string };
}) {
  const t = translator(language);
  const next = nextAvailableText(item, language, t);
  const where = [pick(item.area, language), item.landmark].filter(Boolean).join(" · ");
  return (
    <li className="relative">
      <Link
        href={`/${language}${resultHref(item)}`}
        className="group flex flex-col gap-3 rounded-lg focus-visible:outline-2 focus-visible:outline-focus"
      >
        <PlaceImage
          url={item.imageUrl}
          variants={item.imageVariants}
          name={item.title}
          size="w960"
          className="aspect-[3/2] w-full rounded-lg"
        />
        <span className="flex flex-col gap-1">
          <span className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
            <span className="bv-type-title2 line-clamp-1 max-w-full text-fg group-hover:text-primary">
              {item.title}
            </span>
            <RatingInline average={item.ratingAvg} count={item.ratingCount} language={language} />
          </span>
          {where ? <span className="bv-type-caption text-fg-muted">{where}</span> : null}
          {next ? <span className="bv-type-caption text-fg">{next}</span> : null}
          {extra ? <span className="bv-type-caption text-fg-muted">{extra}</span> : null}
        </span>
      </Link>
      {save && item.locationId ? (
        <SaveButton
          language={language}
          locationId={item.locationId}
          name={item.title}
          saved={save.saved}
          signedIn={save.signedIn}
          className="absolute end-0 top-0"
          pill
        />
      ) : null}
      {action ? (
        <Link
          href={action.href}
          className="bv-type-label mt-2 inline-flex min-h-12 items-center rounded-md border border-border-strong bg-surface-raised px-4 text-fg hover:bg-surface focus-visible:outline-2 focus-visible:outline-focus"
        >
          {action.label}
        </Link>
      ) : null}
    </li>
  );
}
