import type { MessageKey } from "@beavent/i18n";
import { Banner, Button, EmptyState, Section, SkeletonRows, useApp } from "@beavent/native";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback } from "react";

import { Row, Rows } from "@/components/rows";
import { useAccess, type DoorAssignment, type DoorEventRow } from "@/access/provider";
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

/** What a row needs, whether it came from the business's door list or from an assignment alone. */
export interface DoorEntry {
  key: string;
  orgId: string;
  eventId: string;
  title?: string;
  /** Door permission codes held for the event (`events.checkin`, `pos.sell` …). */
  permissions: readonly string[];
  /** `ORGANIZATION`, `EVENT`, `DATES` (may grow). */
  scope: string;
  dates: readonly { startsAt: string; endsAt: string; timezone: string }[];
}

/** The door permissions in the words of what the person does with them (a sentence of verbs, never a badge row). */
const DOOR_ACTIONS: readonly (readonly [string, MessageKey])[] = [
  ["events.manage", "door.events.can.manage"],
  ["events.checkin", "door.events.can.scan"],
  ["pos.sell", "door.events.can.sell"],
  ["pos.cash_drawer", "door.events.can.drawer"],
];

/** The events a person works, from the businesses' door lists, plus any event only an assignment names. */
export function entriesOf(
  doorEvents: readonly DoorEventRow[],
  assignments: readonly DoorAssignment[],
): DoorEntry[] {
  const entries: DoorEntry[] = doorEvents.map(({ orgId, event }) => ({
    key: `${orgId}/${event.id}`,
    orgId,
    eventId: event.id,
    title: event.title,
    permissions: event.permissions,
    scope: event.scope,
    dates: event.dates,
  }));
  const seen = new Set(entries.map((e) => e.key));
  for (const { first, roles } of eventsOf(assignments)) {
    const key = `${first.orgId}/${first.eventId}`;
    if (seen.has(key)) continue;
    const held = assignments.filter(
      (a) => a.orgId === first.orgId && a.eventId === first.eventId && roles.includes(a.role),
    );
    entries.push({
      key,
      orgId: first.orgId,
      eventId: first.eventId,
      title: first.eventTitle,
      permissions: [...new Set(held.flatMap((a) => a.permissions))],
      scope: "EVENT",
      dates: first.dates,
    });
  }
  return entries;
}

/**
 * "My door events" (plan 7.1, B-3): every event the signed-in person may run the door for, by their role in the
 * business or by an assignment (`GET /v1/orgs/{orgId}/door-events`), soonest first, each with its next date in the
 * event's own zone, what the person may do there and how they hold it. One opens the event's door screen. People whose
 * business role manages events also get "All events" (the organizer's list).
 */
export function MyDoorEvents({ titled = true }: { titled?: boolean } = {}) {
  const { t, display } = useApp();
  const router = useRouter();
  const { value, reload } = useAccess();
  const now = useNow();
  // The list may have changed since the app was opened (a manager just assigned this person): look again on arrival.
  useFocusEffect(useCallback(() => reload(), [reload]));

  if (value.state === "signed-out") return null;
  if (value.state === "loading")
    return (
      <Section title={titled ? t("door.mine.title") : undefined}>
        <SkeletonRows count={2} />
      </Section>
    );
  if (value.state === "error")
    return (
      <Section title={titled ? t("door.mine.title") : undefined}>
        <Banner tone="danger">{t("door.mine.error")}</Banner>
        <Button variant="secondary" label={t("action.retry")} onPress={reload} />
      </Section>
    );

  const entries = entriesOf(value.doorEvents, value.assignments);
  const organizes = value.access.memberships.some(
    (m) => m.isOwner || m.permissions.includes("events.manage"),
  );
  const businesses = new Set(value.access.memberships.map((m) => m.orgId)).size;
  const partial = value.doorEventsFailed ? (
    <>
      <Banner tone="warning">{t("door.mine.partial")}</Banner>
      <Button variant="secondary" label={t("action.retry")} onPress={reload} />
    </>
  ) : null;
  if (entries.length === 0 && !organizes)
    return (
      <Section title={titled ? t("door.mine.title") : undefined}>
        {partial ?? (
          <EmptyState
            icon="ticket"
            title={t("door.mine.empty.title")}
            body={t("door.mine.empty.body")}
          />
        )}
      </Section>
    );

  return (
    <Section title={titled ? t("door.mine.title") : undefined}>
      {partial}
      <Rows>
        {entries.map((e) => {
          const date = dateToWork(e.dates, now);
          const when = date ? whenOf(date.startsAt, display, date.timezone) : null;
          const later = date
            ? e.dates.filter((d) => d !== date && Date.parse(d.startsAt) > now).length
            : 0;
          const can = DOOR_ACTIONS.filter(([code]) => e.permissions.includes(code))
            .map(([, key]) => t(key))
            .join(" · ");
          const how =
            e.scope === "DATES"
              ? t("door.events.scope.DATES", { count: e.dates.length })
              : e.scope === "EVENT"
                ? t("door.events.scope.EVENT")
                : e.scope === "ORGANIZATION"
                  ? t("door.events.scope.ORGANIZATION")
                  : "";
          const business =
            businesses > 1
              ? (value.access.memberships.find((m) => m.orgId === e.orgId)?.orgName ?? "")
              : "";
          const lines = [
            [when?.line, later > 0 ? t("door.events.more", { count: later }) : ""]
              .filter(Boolean)
              .join(" · "),
            [can, how].filter(Boolean).join(" · "),
            business,
          ].filter(Boolean);
          return (
            <Row
              key={e.key}
              title={e.title ?? t("door.mine.untitled")}
              subtitle={lines.join("\n")}
              chevron
              accessibilityLabel={[e.title, ...lines].filter(Boolean).join(", ")}
              onPress={() => router.push(`/event/${e.orgId}/${e.eventId}`)}
            />
          );
        })}
        {organizes ? (
          <Row title={t("door.mine.all")} chevron onPress={() => router.push("/events")} />
        ) : null}
      </Rows>
    </Section>
  );
}
