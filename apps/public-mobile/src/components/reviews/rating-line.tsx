import { RatingInline, useApp } from "@beavent/native";
import { ratingLabel, ratingNumber } from "@beavent/venue";

/** "★ 4.9 (312)" on a result row or card (Figma Rating); nothing when nobody has reviewed the place. */
export function RatingLine({ average, count }: { average?: number; count: number }) {
  const { t, language } = useApp();
  if (average === undefined || count === 0) return null;
  return (
    <RatingInline
      value={ratingNumber(average, language)}
      count={String(count)}
      label={`${ratingLabel(average, language, t)}, ${t("reviews.count", { count })}`}
    />
  );
}
