import { Divider, ListRow, useApp } from "@beavent/native";
import { useRouter } from "expo-router";
import { View } from "react-native";

/**
 * "Review this event" on a ticket, from `ticket.review.state` (`GET /v1/me/tickets`): offered when the person was admitted
 * and the date has ended (`ELIGIBLE`), "Your review" once written (`DONE`), nothing otherwise (`NOT_YET`, `NOT_ELIGIBLE`,
 * unknown values, a ticket without the field). It opens `/event-review/{eventId}`, which asks the server again, so a
 * state saved on the phone that is out of date is corrected there.
 *
 * Props: `eventId` (`ticket.event.eventId`), `state` (`ticket.review?.state`), `leadingDivider` (draws a divider above, for a
 * row that follows other rows of a group).
 */
export function ReviewPrompt({
  eventId,
  state,
  leadingDivider,
}: {
  eventId: string;
  state: string | undefined;
  leadingDivider?: boolean;
}) {
  const { t } = useApp();
  const router = useRouter();
  if (state !== "ELIGIBLE" && state !== "DONE") return null;
  const write = state === "ELIGIBLE";
  return (
    <View>
      {leadingDivider ? <Divider /> : null}
      <ListRow
        title={t(write ? "eventReviews.prompt.write" : "eventReviews.prompt.done")}
        subtitle={write ? t("eventReviews.prompt.hint") : undefined}
        chevron
        onPress={() => router.push(`/event-review/${eventId}`)}
      />
    </View>
  );
}
