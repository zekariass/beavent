import Link from "next/link";
import { formatDuration, type Language } from "@beavent/i18n";
import { pick } from "@beavent/venue";
import { fromPriceText, type VendorCard as Vendor } from "@beavent/venue/vendors";
import { VendorImage } from "@/components/vendors/VendorImage";
import { RatingInline } from "@/components/reviews/Stars";
import { translator } from "@/lib/i18n";

/**
 * A vendor in a list: image-led and tappable, so a card with no border and no box (DD9). The cover, then the name and
 * rating, where it works from, and what it costs from (all in).
 */
export function VendorCard({
  vendor,
  language,
  href,
}: {
  vendor: Vendor;
  language: Language;
  href: string;
}) {
  const t = translator(language);
  const where = [vendor.landmark, vendor.area].filter(Boolean).join(" · ");
  const from = fromPriceText(vendor.fromPrice, vendor.fromPricing, language, t);
  const reply = vendor.typicalReplyMinutes
    ? t("eventServices.reply", { time: formatDuration(vendor.typicalReplyMinutes, t) })
    : null;
  return (
    <li>
      <Link
        href={href}
        className="group flex flex-col gap-3 rounded-lg focus-visible:outline-2 focus-visible:outline-focus"
      >
        <VendorImage
          url={vendor.coverUrl ?? vendor.logoUrl}
          name={vendor.name}
          alt={pick(vendor.coverAltText, language)}
          className="aspect-[3/2] w-full rounded-lg"
        />
        <span className="flex flex-col gap-1">
          <span className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
            <span className="bv-type-title2 line-clamp-2 max-w-full text-fg group-hover:text-primary">
              {vendor.name}
            </span>
            <RatingInline average={vendor.rating} count={vendor.reviewCount} language={language} />
          </span>
          {where ? <span className="bv-type-caption text-fg-muted">{where}</span> : null}
          {from ? <span className="bv-type-label text-fg">{from}</span> : null}
          {reply ? <span className="bv-type-caption text-fg-muted">{reply}</span> : null}
        </span>
      </Link>
    </li>
  );
}
