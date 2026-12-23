import type { MessageKey } from "@beavent/i18n";
import {
  Banner,
  EmptyState,
  OptionRow,
  Screen,
  Section,
  SignInPanel,
  SkeletonRows,
  Text,
  useApp,
} from "@beavent/native";
import { space } from "@beavent/ui";
import * as Device from "expo-device";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";

import { useEvent } from "@/access/use-event";
import { Bleed, IconCircle, Row, Rows } from "@/components/rows";
import { useDoor, useDoorEngine } from "@/door/provider";
import { useNow } from "@/door/use-now";
import { whenOf } from "@/lib/when";
import { dateToWork } from "@/logic/access";

/**
 * One event, for the person who works it (plan 7.1, B-3): the date being worked, what they may do at the door (scan with
 * this phone, sell tickets, the day's sales, the cash drawer, door conflicts) and, for organizers, the numbers, the
 * attendees and the event's controls. Every row is there only when the person's role (or their assignment to this event
 * or date) allows it; the server checks again.
 */
export default function EventScreen() {
  const { orgId, eventId, d } = useLocalSearchParams<{
    orgId: string;
    eventId: string;
    d?: string;
  }>();
  const { t, display, signedIn, api } = useApp();
  const router = useRouter();
  const door = useDoor();
  const now = useNow();
  const engine = useDoorEngine();
  const event = useEvent(orgId, eventId);
  const [chosen, setChosen] = useState<string | undefined>(d);
  const [pairing, setPairing] = useState(false);
  const [pairError, setPairError] = useState<string | null>(null);

  const title = <Stack.Screen options={{ title: t("door.event.title") }} />;
  if (signedIn === false)
    return (
      <Screen edges={[]}>
        {title}
        <SignInPanel />
      </Screen>
    );
  if (event.state.state === "loading" || !event.rightsKnown)
    return (
      <Screen edges={[]}>
        {title}
        <SkeletonRows count={4} />
      </Screen>
    );
  if (event.state.state !== "ready")
    return (
      <Screen edges={[]}>
        {title}
        <EmptyState
          title={t(event.state.state === "notFound" ? "door.event.notFound" : "door.event.error")}
          action={
            event.state.state === "error"
              ? { label: t("action.retry"), onPress: event.reload }
              : undefined
          }
        />
      </Screen>
    );

  const info = event.state.info;
  const working = info.dates.find((x) => x.id === chosen) ?? dateToWork(info.dates, now);
  const date = working?.id;
  const when = working ? whenOf(working.startsAt, display, working.timezone) : null;
  const q = date ? `?d=${date}` : "";
  const here = door.phase === "paired" && door.event?.id === eventId;

  const canManageDoor = event.can("events.manage", date);
  const canSell = event.can("pos.sell", date);
  const canDrawer = event.can("pos.cash_drawer", date);
  const canDoor = event.can("events.checkin", date) || canManageDoor;
  const canNumbers = event.can("events.manage") || event.can("reports.view");
  const canAttendees = event.can("events.attendees") || event.can("events.manage");
  const canControls = event.orgLevel("events.publish");
  const nothing =
    !canDoor && !canSell && !canDrawer && !canNumbers && !canAttendees && !canControls;

  async function pairHere() {
    if (!date) return;
    setPairing(true);
    setPairError(null);
    try {
      const { data } = await api.POST("/v1/orgs/{orgId}/events/{eventId}/devices", {
        params: { path: { orgId, eventId } },
        body: {
          name: Device.deviceName ?? Device.modelName ?? t("door.event.pair.deviceName"),
          occurrenceId: date,
          offlineEnabled: true,
          // This phone is the signed-in person's own: their name goes on the entries they scan.
          forMe: true,
        },
      });
      if (!data) {
        setPairError(t("door.event.pair.failed"));
      } else {
        const result = await engine.pair(data.pairingCode);
        if (!result.ok) setPairError(t("door.event.pair.failed"));
        else router.replace("/checkin");
      }
    } catch {
      setPairError(t("door.pair.error.offline"));
    }
    setPairing(false);
  }

  return (
    <Screen edges={[]}>
      {title}
      <View style={{ gap: space[2] }}>
        <Text role="headline" accessibilityRole="header">
          {info.title || t("door.mine.untitled")}
        </Text>
        {info.status ? (
          <Text role="label" tone="muted">
            {t(`portal.events.status.${info.status as "DRAFT"}` as MessageKey)}
          </Text>
        ) : null}
        {when ? (
          <View accessible accessibilityLabel={`${when.day.primary}, ${when.time.primary}`}>
            <Text role="bodySmall" tone="muted" numeric>
              {when.line}
            </Text>
            <Text role="caption" tone="muted" numeric>
              {when.secondLine}
            </Text>
          </View>
        ) : null}
      </View>

      {info.dates.length > 1 ? (
        <Section title={t("door.event.date")}>
          <Rows>
            {info.dates.map((x) => {
              const w = whenOf(x.startsAt, display, x.timezone);
              return (
                <Bleed key={x.id}>
                  <OptionRow
                    title={w.line}
                    subtitle={w.secondLine}
                    selected={x.id === date}
                    onPress={() => setChosen(x.id)}
                  />
                </Bleed>
              );
            })}
          </Rows>
        </Section>
      ) : null}

      {nothing ? (
        <EmptyState icon="lock" title={t("door.event.nothing")} />
      ) : (
        <>
          {canDoor || canSell || canDrawer ? (
            <Section title={t("door.event.atDoor")}>
              <Rows>
                {canDoor && here ? (
                  <Row
                    leading={<IconCircle icon="scan" tone="neutral" />}
                    title={t("door.home.scan")}
                    subtitle={t("door.event.paired")}
                    chevron
                    onPress={() => router.push("/door/scan")}
                  />
                ) : null}
                {canDoor && here ? (
                  <Row
                    leading={<IconCircle icon="search" tone="neutral" />}
                    title={t("door.home.find")}
                    chevron
                    onPress={() => router.push("/door/lookup")}
                  />
                ) : null}
                {canDoor && !here && canManageDoor ? (
                  <Row
                    leading={<IconCircle icon="device" tone="neutral" />}
                    title={t("door.event.pair.row")}
                    subtitle={t("door.event.pair.hint")}
                    chevron
                    onPress={() => void pairHere()}
                  />
                ) : null}
                {canDoor && !here && !canManageDoor ? (
                  <Row
                    leading={<IconCircle icon="device" tone="neutral" />}
                    title={t("door.event.pair.code")}
                    subtitle={t("door.event.pair.codeHint")}
                    chevron
                    onPress={() => router.push("/checkin")}
                  />
                ) : null}
                {canSell ? (
                  <Row
                    leading={<IconCircle icon="ticket" tone="neutral" />}
                    title={t("door.home.sell")}
                    chevron
                    onPress={() =>
                      router.push(
                        `/door/sell?orgId=${orgId}&eventId=${eventId}${date ? `&d=${date}` : ""}`,
                      )
                    }
                  />
                ) : null}
                {canSell ? (
                  <Row
                    leading={<IconCircle icon="receipt" tone="neutral" />}
                    title={t("door.day.title")}
                    chevron
                    onPress={() => router.push(`/event/${orgId}/${eventId}/day${q}`)}
                  />
                ) : null}
                {canDrawer ? (
                  <Row
                    leading={<IconCircle icon="wallet" tone="neutral" />}
                    title={t("door.drawer.title")}
                    chevron
                    onPress={() => router.push(`/event/${orgId}/${eventId}/drawer${q}`)}
                  />
                ) : null}
                {canDoor ? (
                  <Row
                    leading={<IconCircle icon="warning" tone="neutral" />}
                    title={t("door.conflicts.screen.title")}
                    chevron
                    onPress={() => router.push(`/event/${orgId}/${eventId}/conflicts${q}`)}
                  />
                ) : null}
              </Rows>
              {pairError ? <Banner tone="danger">{pairError}</Banner> : null}
              {pairing ? (
                <Text role="label" tone="muted" accessibilityLiveRegion="polite">
                  {t("door.event.pair.working")}
                </Text>
              ) : null}
            </Section>
          ) : null}

          {canNumbers || canAttendees || canControls ? (
            <Section title={t("door.event.organizer")}>
              <Rows>
                {canNumbers ? (
                  <Row
                    leading={<IconCircle icon="chart" tone="neutral" />}
                    title={t("door.event.numbers")}
                    chevron
                    onPress={() => router.push(`/event/${orgId}/${eventId}/numbers`)}
                  />
                ) : null}
                {canAttendees ? (
                  <Row
                    leading={<IconCircle icon="users" tone="neutral" />}
                    title={t("events.ops.step.attendees")}
                    chevron
                    onPress={() => router.push(`/event/${orgId}/${eventId}/attendees${q}`)}
                  />
                ) : null}
                {canControls ? (
                  <Row
                    leading={<IconCircle icon="settings" tone="neutral" />}
                    title={t("events.ops.step.manage")}
                    chevron
                    onPress={() => router.push(`/event/${orgId}/${eventId}/manage`)}
                  />
                ) : null}
              </Rows>
            </Section>
          ) : null}
        </>
      )}
    </Screen>
  );
}
