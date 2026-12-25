import type { Schemas } from "@beavent/api-client";
import { Divider, ListRow, Section, useApp } from "@beavent/native";
import { space } from "@beavent/ui";
import { pick } from "@beavent/venue";
import { useRouter, type Href } from "expo-router";
import { View } from "react-native";

import { clock, useCountdown } from "@/hooks/use-countdown";
import { eventWhenLines } from "@/wallet/format.ts";

type Entry = Schemas["EventWaitlistEntry"];
type Reminder = Schemas["EventReminder"];

/** Where an event is held when its time zone is not given (the platform starts in Ethiopia). */
const DEFAULT_ZONE = "Africa/Addis_Ababa";

/**
 * Bookings: the person's places on events' waitlists (an offer shows the time left to buy) and the events they asked to
 * be reminded of when tickets go on sale. Rows with dividers (DD9); a place opens its screen, a reminder the event.
 */
export function EventWaitlistSection({
  entries,
  reminders,
}: {
  entries: Entry[];
  reminders: Reminder[];
}) {
  const { t, display } = useApp();
  const router = useRouter();
  return (
    <>
      {entries.length > 0 ? (
        <Section title={t("event-waitlist.section")}>
          <View style={{ marginHorizontal: -space[4] }}>
            {entries.map((e, k) => (
              <View key={e.id}>
                {k > 0 && <Divider />}
                <EntryRow
                  entry={e}
                  onPress={() => router.push(`/event-waitlist/${e.id}` as Href)}
                />
              </View>
            ))}
          </View>
        </Section>
      ) : null}
      {reminders.length > 0 ? (
        <Section title={t("event-waitlist.reminders.section")}>
          <View style={{ marginHorizontal: -space[4] }}>
            {reminders.map((r, k) => (
              <View key={r.id}>
                {k > 0 && <Divider />}
                <ListRow
                  title={r.event.title}
                  subtitle={[
                    ...whenLines(r.event, display),
                    t("event-waitlist.reminders.item"),
                  ].join("\n")}
                  chevron
                  onPress={() =>
                    router.push(`/e/${r.event.organizerSlug}/${r.event.eventSlug}` as Href)
                  }
                />
              </View>
            ))}
          </View>
        </Section>
      ) : null}
    </>
  );
}

/** The date and time of an event in both calendars and clocks (DD7), one line each; nothing when the event has no date yet. */
function whenLines(event: Entry["event"], display: ReturnType<typeof useApp>["display"]): string[] {
  if (!event.startsAt) return [];
  const lines = eventWhenLines(
    { startsAt: event.startsAt, timezone: event.timezone ?? DEFAULT_ZONE },
    display,
  );
  return [lines.primary, lines.secondary];
}

/** One place: the event, what is wanted, and the number in line, or the time left on the tickets held. */
function EntryRow({ entry, onPress }: { entry: Entry; onPress: () => void }) {
  const { t, language, display } = useApp();
  const open = entry.status === "OFFERED" && entry.offer?.status === "OPEN" ? entry.offer : null;
  const seconds = useCountdown(open?.expiresAt);
  const held = open !== null && seconds !== null && seconds > 0;
  const wanted = t("event-waitlist.wanted", {
    count: open ? open.quantity : entry.quantity,
    ticket: pick(entry.ticketTypeName, language),
  });
  return (
    <ListRow
      title={entry.event.title}
      subtitle={[
        ...whenLines(entry.event, display),
        [
          wanted,
          held
            ? t("event-waitlist.offer.heldFor", { time: clock(seconds) })
            : entry.position
              ? t("event-waitlist.position", { position: entry.position })
              : t("event-waitlist.status.WAITING"),
        ].join(" · "),
      ].join("\n")}
      trailing={held ? t("event-waitlist.offer.buy") : undefined}
      trailingTone="warning"
      chevron
      onPress={onPress}
    />
  );
}
