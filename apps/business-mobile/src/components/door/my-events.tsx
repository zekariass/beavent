import type { MessageKey } from "@beavent/i18n";
import {
  Banner,
  Button,
  EmptyState,
  Group,
  ListRow,
  Section,
  SkeletonRows,
  useApp,
} from "@beavent/native";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback } from "react";

import { useAccess, type DoorAssignment } from "@/access/provider";
import { useNow } from "@/door/use-now";
import { dateToWork } from "@/logic/access";
import { whenOf } from "@/lib/when";

/** One row per event (a person may hold several roles at one event): its first assignment and every role. */
export function eventsOf(assignments: readonly DoorAssignment[]) {
  const byEvent = new Map<string, { first: DoorAssignment; roles: string[] }>();
  for (const a of assignments) {
    const key = `${a.orgId}/${a.eventId}`;
    const held = byEvent.get(key);
    if (held) {
      if (!held.roles.includes(a.role)) held.roles.push(a.role);
    } else byEvent.set(key, { first: a, roles: [a.role] });
  }
  return [...byEvent.values()];
}

/**
 * "My door events" (plan 7.1, B-3): the events and dates the signed-in person is assigned to work, soonest first; one
 * opens the event's door screen. People whose business role manages events also get "All events" (the organizer's list).
 */
export function MyDoorEvents() {
  const { t, display } = useApp();
  const router = useRouter();
  const { value, reload } = useAccess();
  const now = useNow();
  // The list may have changed since the app was opened (a manager just assigned this person): look again on arrival.
  useFocusEffect(useCallback(() => reload(), [reload]));

  if (value.state === "signed-out") return null;
  if (value.state === "loading")
    return (
      <Section title={t("door.mine.title")}>
        <SkeletonRows count={2} />
      </Section>
    );
  if (value.state === "error")
    return (
      <Section title={t("door.mine.title")}>
        <Banner tone="danger">{t("door.mine.error")}</Banner>
        <Button variant="secondary" label={t("action.retry")} onPress={reload} />
      </Section>
    );

  const events = eventsOf(value.assignments);
  const organizes = value.access.memberships.some(
    (m) => m.isOwner || m.permissions.includes("events.manage"),
  );
  if (events.length === 0 && !organizes)
    return (
      <Section title={t("door.mine.title")}>
        <EmptyState title={t("door.mine.empty.title")} body={t("door.mine.empty.body")} />
      </Section>
    );

  return (
    <Section title={t("door.mine.title")}>
      <Group>
        {events.map(({ first, roles }) => {
          const date = dateToWork(first.dates, now);
          const when = date ? whenOf(date.startsAt, display, date.timezone) : null;
          const roleText = roles.map((r) => t(`door.mine.role.${r}` as MessageKey)).join(" · ");
          return (
            <ListRow
              key={`${first.orgId}/${first.eventId}`}
              title={first.eventTitle ?? t("door.mine.untitled")}
              subtitle={[when?.line, roleText].filter(Boolean).join(" · ")}
              chevron
              accessibilityLabel={[first.eventTitle, when?.line, roleText]
                .filter(Boolean)
                .join(", ")}
              onPress={() => router.push(`/event/${first.orgId}/${first.eventId}`)}
            />
          );
        })}
        {organizes ? (
          <ListRow title={t("door.mine.all")} chevron onPress={() => router.push("/events")} />
        ) : null}
      </Group>
    </Section>
  );
}
