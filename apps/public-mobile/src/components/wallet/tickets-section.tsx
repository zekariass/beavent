import { localized } from "@beavent/i18n";
import {
  Banner,
  Button,
  Divider,
  DualLine,
  ListRow,
  Section,
  SkeletonRows,
  Text,
  useApp,
} from "@beavent/native";
import { space } from "@beavent/ui";
import { useRouter } from "expo-router";
import { View } from "react-native";

import { ReviewPrompt } from "@/components/reviews/review-prompt";
import { eventWhenLines, momentText } from "@/wallet/format.ts";
import { groupByDate, splitTickets, stateKey, type WalletEntry } from "@/wallet/model.ts";
import type { Wallet } from "@/wallet/use-wallet.ts";

/** One prompt per event: offered when any ticket of the group can be reviewed, "your review" when one already was. */
const reviewState = (group: WalletEntry[]): string | undefined => {
  const states = group.map((e) => e.ticket.review?.state);
  return states.includes("ELIGIBLE") ? "ELIGIBLE" : states.includes("DONE") ? "DONE" : undefined;
};

/**
 * The tickets part of Bookings: tickets other people offered, then the person's own, upcoming or past, grouped by event
 * date. They come from the copy saved on the phone at once, so the list is there with no connection; a banner says when
 * what is shown could not be refreshed. Rows with dividers, not cards (DD9). Shows nothing when there is nothing.
 */
export function TicketsSection({
  wallet,
  past,
  retry = true,
}: {
  wallet: Wallet;
  past: boolean;
  /** Offer "Try again" when the tickets could not be loaded; a page that has its own one for everything turns it off. */
  retry?: boolean;
}) {
  const { t, language, display } = useApp();
  const router = useRouter();
  const shown = splitTickets(wallet.entries, past, wallet.now);
  const groups = groupByDate(shown);
  const offers = past ? [] : wallet.offers;

  const notice =
    wallet.notice && wallet.savedAt !== null ? (
      <Banner tone={wallet.notice === "old" ? "warning" : "info"}>
        {[
          t("wallet.stale.failed", { time: momentText(wallet.savedAt, display) }),
          wallet.notice === "old" ? t("wallet.stale.old") : null,
        ]
          .filter(Boolean)
          .join(" ")}
      </Banner>
    ) : null;

  return (
    <>
      {offers.length > 0 ? (
        <Section title={t("events.tickets.offers")}>
          <View style={{ marginHorizontal: -space[4] }}>
            {offers.map((o, k) => (
              <View key={o.id}>
                {k > 0 && <Divider />}
                <ListRow
                  title={
                    o.fromName
                      ? t("events.tickets.offers.from", { name: o.fromName })
                      : t("events.tickets.offers.someone")
                  }
                  subtitle={o.event.title}
                  leadingIcon="gift"
                  leadingBadge
                  chevron
                  onPress={() => router.push(`/ticket-offer/${o.id}`)}
                />
              </View>
            ))}
          </View>
        </Section>
      ) : null}
      {!wallet.settled && wallet.entries.length === 0 ? (
        <Section title={t("nav.tickets")}>
          <SkeletonRows count={2} />
        </Section>
      ) : wallet.failed && wallet.entries.length === 0 ? (
        <Section title={t("nav.tickets")}>
          <View style={{ gap: space[3] }}>
            <Banner tone="danger">{t("events.tickets.loadError.title")}</Banner>
            {retry ? (
              <Button variant="secondary" label={t("action.retry")} onPress={wallet.refresh} />
            ) : null}
          </View>
        </Section>
      ) : groups.length > 0 ? (
        <Section title={t("nav.tickets")}>
          {notice}
          {groups.map((group) => {
            const event = group[0]!.ticket.event;
            return (
              <View key={event.occurrenceId} style={{ gap: space[1] }}>
                <Text role="title2" accessibilityRole="header">
                  {event.title}
                </Text>
                <DualLine value={eventWhenLines(event, display)} role="label" />
                <View style={{ marginHorizontal: -space[4] }}>
                  {group.map((e, k) => (
                    <View key={e.ticket.id}>
                      {k > 0 && <Divider />}
                      <ListRow
                        title={localized(e.ticket.ticketType.name, language)}
                        subtitle={`${e.ticket.serial} · ${t(stateKey(e.ticket, wallet.now))}`}
                        leadingIcon="ticket"
                        leadingBadge
                        chevron
                        onPress={() => router.push(`/ticket/${e.ticket.id}`)}
                      />
                    </View>
                  ))}
                  <ReviewPrompt eventId={event.eventId} state={reviewState(group)} leadingDivider />
                </View>
              </View>
            );
          })}
        </Section>
      ) : null}
    </>
  );
}
