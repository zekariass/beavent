import type { Language } from "@beavent/i18n";
import type { ReviewPage } from "@beavent/venue";
import { ReviewList } from "@/components/reviews/ReviewList";
import { RatingSummary } from "@/components/reviews/RatingSummary";
import { translator } from "@/lib/i18n";

/**
 * The reviews of a place or a business: the average, how the stars spread, then the newest reviews. With none yet it
 * says so plainly. Only people with a completed visit can review, so every one shown is verified.
 */
export function ReviewsSection({
  page,
  language,
  business,
  businessName,
  location,
  showPlace,
  id,
}: {
  page: ReviewPage;
  language: Language;
  business: string;
  businessName: string;
  location?: string;
  showPlace?: boolean;
  id?: string;
}) {
  const t = translator(language);
  const { summary } = page;
  return (
    <section id={id} className="flex scroll-mt-16 flex-col gap-4">
      <h2 className="bv-type-title2 text-fg">{t("reviews.title")}</h2>
      <RatingSummary summary={summary} language={language} noneHint={t("reviews.noneHint")} />
      {summary.average !== undefined && summary.count > 0 ? (
        <ReviewList
          language={language}
          business={business}
          businessName={businessName}
          location={location}
          initial={page.items}
          cursor={page.nextCursor}
          showPlace={showPlace}
        />
      ) : null}
    </section>
  );
}
