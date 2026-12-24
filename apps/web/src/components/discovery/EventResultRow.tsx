import Link from "next/link";
import type { Language } from "@beavent/i18n";
import { eventStartText, pick, resultHref, resultPrice, type SearchItem } from "@beavent/venue";
import { PlaceImage } from "@/components/discovery/PlaceImage";
import { searchTitle } from "@/lib/event-text";
import { translator } from "@/lib/i18n";

/**
 * One event in a result list: its picture, name, when, where and the price when tickets are on sale. Rows with
 * dividers, not cards (DD9).
 */
export function EventResultRow({ item, language }: { item: SearchItem; language: Language }) {
  const t = translator(language);
  const title = searchTitle(item, language);
  const href = `/${language}${resultHref(item)}`;
  const when =
    item.nextStartsAt && item.timezone
      ? eventStartText(item.nextStartsAt, item.timezone, language)
      : null;
  const where = [
    item.online ? t("results.event.online") : "",
    item.landmark ?? "",
    pick(item.area, language),
  ]
    .filter(Boolean)
    .join(" · ");
  const priceText = resultPrice(item, language, t);
  const focus = "focus-visible:outline-2 focus-visible:outline-focus";
  return (
    <li className="flex gap-4 border-b border-border py-4">
      <Link href={href} tabIndex={-1} aria-hidden="true" className="shrink-0">
        <PlaceImage
          url={item.imageUrl}
          variants={item.imageVariants}
          name={title}
          className="size-[104px] rounded-lg"
        />
      </Link>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <Link
          href={href}
          className={`bv-type-body line-clamp-2 min-h-6 font-semibold text-fg hover:text-primary ${focus}`}
        >
          {title}
        </Link>
        {when ? <p className="bv-type-label text-fg">{when}</p> : null}
        {where ? <p className="bv-type-label text-fg-muted">{where}</p> : null}
        <p className="bv-type-caption text-fg-muted">{pick(item.category, language)}</p>
        {priceText ? <p className="bv-type-label text-fg">{priceText}</p> : null}
      </div>
    </li>
  );
}
