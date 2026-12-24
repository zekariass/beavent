import {
  BottomSheet,
  Banner,
  Button,
  ScreenTitle,
  Section,
  SkeletonRows,
  Text,
  useApp,
  Row,
  Rows,
} from "@beavent/native";
import { space } from "@beavent/ui";
import { useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";

import { useEventOrg } from "@/access/use-event-org";
import { useDoor, useDoorEngine } from "@/door/provider";
import { useNow } from "@/door/use-now";
import { whenOf } from "@/lib/when";

import { LiveCounters } from "./live-counters";
import { ageText, ConnectionLine, DoorNotices } from "./status";

/** The paired phone's door screen: what it works on, its connection, its counters and the two ways to check people in. */
export function DoorHome() {
  const { t, display } = useApp();
  const router = useRouter();
  const engine = useDoorEngine();
  const door = useDoor();
  const [confirming, setConfirming] = useState(false);
  const occurrence = door.occurrence;
  // Shown in the zone of the date's place (display only: the times stay UTC everywhere else).
  const when = occurrence ? whenOf(occurrence.startsAt, display, occurrence.timezone) : null;
  const day = when?.day ?? null;
  const start = when?.time ?? null;
  const manifest = door.manifest;
  const now = useNow();
  const orgId = useEventOrg(door.event?.id);

  return (
    <>
      <View style={{ gap: space[2] }}>
        <ScreenTitle>{t("door.tab")}</ScreenTitle>
        <Text role="title2" accessibilityRole="header">
          {door.event?.title ?? t("door.tab")}
        </Text>
        {day && start ? (
          <View accessible accessibilityLabel={`${day.primary}, ${start.primary}`}>
            <Text role="bodyMedium" tone="muted" numeric>
              {`${day.primary} · ${start.primary}`}
            </Text>
            <Text role="caption" tone="muted" numeric>
              {`${day.secondary} · ${start.secondary}`}
            </Text>
          </View>
        ) : null}
        <Text role="bodySmall" tone="muted">
          {t("door.home.pairedAs", { device: door.device?.name ?? "" })}
        </Text>
      </View>

      <View style={{ gap: space[3] }}>
        <ConnectionLine />
        {manifest.state === "loading" ? (
          <>
            <Text role="bodySmall" tone="muted">
              {t("door.manifest.loading")}
            </Text>
            <SkeletonRows count={1} />
          </>
        ) : manifest.state === "ready" ? (
          <Text role="bodySmall" tone="muted" numeric>
            {t("door.manifest.ready", {
              count: manifest.count,
              age: ageText(manifest.syncedAt ?? now, now, t),
            })}
          </Text>
        ) : door.device && !door.device.offlineEnabled ? (
          <Banner tone="info">{t("door.manifest.none")}</Banner>
        ) : null}
        <DoorNotices />
      </View>

      <View style={{ gap: space[3] }}>
        <Button
          label={t("door.home.scan")}
          size="lg"
          block
          onPress={() => router.push("/door/scan")}
        />
        <Button
          label={t("door.home.find")}
          variant="secondary"
          size="lg"
          block
          onPress={() => router.push("/door/lookup")}
        />
        <Button
          label={t("door.home.sell")}
          variant="secondary"
          size="lg"
          block
          onPress={() => router.push("/door/sell")}
        />
        {orgId && door.event ? (
          <View style={{ alignItems: "flex-start" }}>
            <Button
              flush
              label={t("door.home.event")}
              variant="tertiary"
              onPress={() => router.push(`/event/${orgId}/${door.event!.id}`)}
            />
          </View>
        ) : null}
      </View>

      <LiveCounters />

      <Section title={t("door.home.thisPhone")}>
        <Rows>
          <Row
            title={t("door.count.admitted")}
            trailing={String(door.counters.admitted)}
            trailingTone="strong"
          />
          <Row
            title={t("door.count.already")}
            trailing={String(door.counters.alreadyInside)}
            trailingTone="strong"
          />
          <Row
            title={t("door.count.refused")}
            trailing={String(door.counters.refused)}
            trailingTone="strong"
          />
          <Row
            title={t("door.count.exited")}
            trailing={String(door.counters.exited)}
            trailingTone="strong"
          />
          <Row
            title={t("door.count.conflicts")}
            trailing={String(door.counters.conflicts)}
            trailingTone="strong"
          />
        </Rows>
      </Section>

      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[4] }}>
        <Button
          variant="tertiary"
          flush
          label={t("door.sync.now")}
          loading={door.sync.busy}
          onPress={() => void engine.syncNow()}
        />
        <Button
          variant="destructiveTertiary"
          flush
          label={t("door.unpair.action")}
          onPress={() => setConfirming(true)}
        />
      </View>

      <BottomSheet
        visible={confirming}
        onClose={() => setConfirming(false)}
        title={t("door.unpair.title")}
        closeLabel={t("door.unpair.cancel")}
        footer={
          <Button
            variant="destructive"
            size="lg"
            block
            label={t("door.unpair.confirm")}
            onPress={() => {
              setConfirming(false);
              void engine.unpair();
            }}
          />
        }
      >
        <View style={{ gap: space[3] }}>
          <Text role="body">{t("door.unpair.body")}</Text>
          {door.waiting > 0 && (
            <Text role="body">{t("door.unpair.waiting", { count: door.waiting })}</Text>
          )}
        </View>
      </BottomSheet>
    </>
  );
}
