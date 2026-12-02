import { Banner, Button, Icon, Text, useApp } from "@beavent/native";
import { space } from "@beavent/ui";
import { View } from "react-native";

import { useDoor, useDoorEngine } from "@/door/provider";
import { useNow } from "@/door/use-now";
import type { Translate } from "@beavent/i18n";

/** "2 hours ago" for a past time, in the person's language. */
export function ageText(since: number, now: number, t: Translate): string {
  const minutes = Math.max(0, Math.floor((now - since) / 60_000));
  if (minutes < 1) return t("door.age.now");
  if (minutes < 60) return t("door.age.minutes", { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return t("door.age.hours", { count: hours });
  return t("door.age.days", { count: Math.floor(hours / 24) });
}

/** Online or offline and how many scans wait: always visible while scanning (B-3 "Offline · 23 scans to sync"). */
export function ConnectionLine() {
  const { t } = useApp();
  const { connection, waiting } = useDoor();
  const text =
    connection === "offline"
      ? t("door.sync.offline", { count: waiting })
      : connection === "online"
        ? waiting > 0
          ? t("door.sync.sending", { count: waiting })
          : t("door.sync.online")
        : t("door.sync.unknown");
  return (
    <View
      accessible
      accessibilityLiveRegion="polite"
      style={{ flexDirection: "row", alignItems: "center", gap: space[2], flexShrink: 1 }}
    >
      <Icon
        name={connection === "offline" ? "warning" : connection === "online" ? "success" : "info"}
        size="sm"
        tone={connection === "offline" ? "warning" : connection === "online" ? "success" : "info"}
      />
      <Text role="label" numeric style={{ flexShrink: 1 }}>
        {text}
      </Text>
    </View>
  );
}

/**
 * The things staff must know before they scan: the ticket list is old or refused, the phone's clock is wrong, scans could
 * not be sent, two phones let one ticket in. Each is a banner with its own way out.
 */
export function DoorNotices({ withConflicts = true }: { withConflicts?: boolean }) {
  const { t } = useApp();
  const engine = useDoorEngine();
  const door = useDoor();
  const now = useNow();
  const stale =
    door.manifest.syncedAt !== undefined &&
    door.connection === "offline" &&
    now - door.manifest.syncedAt > 3_600_000;
  const skewMinutes =
    door.clockSkewMs === undefined ? 0 : Math.round(Math.abs(door.clockSkewMs) / 60_000);
  return (
    <View style={{ gap: space[3] }}>
      {door.manifest.state === "refused" && (
        <Banner tone="danger">{t("door.manifest.refused")}</Banner>
      )}
      {door.manifest.state === "error" && (
        <Banner tone="warning">{t("door.manifest.error")}</Banner>
      )}
      {door.manifest.state === "ready" &&
        door.manifest.problem &&
        door.manifest.problem !== "network" &&
        door.manifest.problem !== "server" && (
          <Banner tone="warning">{t("door.manifest.refused")}</Banner>
        )}
      {stale && door.manifest.syncedAt !== undefined && (
        <Banner tone="warning">
          {t("door.manifest.stale", { age: ageText(door.manifest.syncedAt, now, t) })}
        </Banner>
      )}
      {skewMinutes >= 2 && (
        <Banner tone="warning">{t("door.clock", { minutes: skewMinutes })}</Banner>
      )}
      {door.sync.failed && door.waiting > 0 && door.connection !== "offline" && (
        <View style={{ gap: space[2] }}>
          <Banner tone="warning">{t("door.sync.failed")}</Banner>
          <Button
            variant="secondary"
            label={t("door.sync.retry")}
            loading={door.sync.busy}
            onPress={() => void engine.syncNow()}
          />
        </View>
      )}
      {door.rejected > 0 && (
        <Banner tone="info">{t("door.rejected", { count: door.rejected })}</Banner>
      )}
      {withConflicts && door.conflicts.length > 0 && (
        <View style={{ gap: space[2] }}>
          <Banner tone="warning">
            {`${t("door.conflicts.title", { count: door.conflicts.length })}. ${t("door.conflicts.body")}`}
          </Banner>
          <Button
            variant="tertiary"
            label={t("door.conflicts.dismiss")}
            onPress={() => void engine.acknowledgeConflicts()}
          />
        </View>
      )}
    </View>
  );
}
