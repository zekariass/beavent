import type { Language } from "@beavent/i18n";
import { EventReviewList } from "@/components/reviews/EventReviewList";
import { RatingSummary } from "@/components/reviews/RatingSummary";
import { translator } from "@/lib/i18n";
import type { EventReviewPage } from "@/lib/event-reviews-actions";

/**
 * The reviews of an event: the average, how the stars spread, then the newest reviews. Only people who were admitted at
 * the door can review, so every one shown is of someone who came (the hint says so when there is none yet).
 */
export function EventReviewsSection({
  page,
  language,
  organizer,
  event,
  organizerName,
  signedIn,
}: {
  page: EventReviewPage;
  language: Language;
  organizer: string;
  event: string;
  organizerName: string;
  signedIn: boolean;
}) {
  const t = translator(language);
  return (
    <section id="reviews" className="flex scroll-mt-16 flex-col gap-4">
      <h2 className="bv-type-title1 text-fg">{t("reviews.title")}</h2>
      <RatingSummary
        summary={page.summary}
        language={language}
        noneHint={t("eventReviews.list.noneHint")}
      />
      {page.items.length > 0 ? (
        <EventReviewList
          language={language}
          organizer={organizer}
          event={event}
          organizerName={organizerName}
          initial={page.items}
          cursor={page.nextCursor}
          signedIn={signedIn}
        />
      ) : null}
    </section>
  );
}
