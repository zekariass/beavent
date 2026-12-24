import type { Schemas } from "@beavent/api-client";
import type { Language } from "@beavent/i18n";
import { ratingLabel, ratingNumber, ratingShares, STARS } from "@beavent/venue";
import { StarIcon } from "@/components/reviews/Stars";
import { translator } from "@/lib/i18n";

/**
 * The average, the count and how the stars spread (the bars are decoration: the block reads as "Rated 4.5 out of 5,
 * 12 reviews"). With no review it says so, with `noneHint` as the second line.
 */
export function RatingSummary({
  summary,
  language,
  noneHint,
}: {
  summary: Schemas["ReviewSummary"];
  language: Language;
  noneHint: string;
}) {
  const t = translator(language);
  if (summary.average === undefined || summary.count === 0) {
    return (
      <div className="flex flex-col gap-1">
        <p className="bv-type-body text-fg">{t("reviews.none")}</p>
        <p className="bv-type-label text-fg-muted">{noneHint}</p>
      </div>
    );
  }
  const shares = ratingShares(summary);
  return (
    <div className="flex flex-wrap items-center gap-x-8 gap-y-4">
      <div
        className="flex flex-col gap-1"
        role="group"
        aria-label={ratingLabel(summary.average, language, t)}
      >
        <p className="bv-type-display text-fg">{ratingNumber(summary.average, language)}</p>
        <p className="bv-type-label text-fg-muted">
          {t("reviews.count", { count: summary.count })}
        </p>
      </div>
      <ul className="flex min-w-48 flex-1 flex-col gap-1" aria-hidden="true">
        {[...STARS].reverse().map((n) => (
          <li key={n} className="flex items-center gap-2">
            <span className="bv-type-caption inline-flex w-6 items-center gap-0.5 text-fg-muted">
              {n}
              <StarIcon filled className="size-3" />
            </span>
            <span className="h-2 flex-1 rounded-full bg-border">
              <span
                className="block h-2 rounded-full bg-primary"
                style={{ width: `${Math.round((shares[n - 1] ?? 0) * 100)}%` }}
              />
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
