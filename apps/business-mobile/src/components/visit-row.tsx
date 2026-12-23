import type { Schemas } from "@beavent/api-client";
import { Divider, Icon, StatusLabel, Text, useApp, type StatusTone } from "@beavent/native";
import { space } from "@beavent/ui";
import { Pressable, View } from "react-native";

import { useRange, useServiceName, type Visit } from "@/components/visit";

/** The people serving a visit, by name, from the calendar's columns. */
export function peopleOf(visit: Visit, staff: Map<string, string>): string {
  return [...new Set(visit.items.map((i) => (i.staffId ? staff.get(i.staffId) : "")))]
    .filter(Boolean)
    .join(", ");
}

export const staffNames = (columns: Schemas["CalendarColumn"][]): Map<string, string> =>
  new Map(columns.map((s) => [s.staffId, s.name]));

/** The tone of a visit's status label (Figma: waiting = warning, payment = info, done = success, no-show = neutral). */
export const statusTone = (status: Visit["status"]): StatusTone =>
  status === "REQUESTED"
    ? "warning"
    : status === "COMPLETED"
      ? "success"
      : status === "NO_SHOW"
        ? "neutral"
        : status === "CONFIRMED"
          ? "success"
          : "info";

/**
 * One visit in a plain list (DD9: rows with dividers; Figma B-TD-01): the start time in the person's convention with
 * the other one under it, who, what and with whom, a status label when it is not simply confirmed, a chevron. The
 * divider is above the row.
 */
export function VisitRow({
  visit,
  staff,
  zone,
  onPress,
  first,
}: {
  visit: Visit;
  staff: Map<string, string>;
  zone: string;
  onPress: () => void;
  first?: boolean;
}) {
  const { t, colors } = useApp();
  const range = useRange(zone);
  const nameOf = useServiceName();
  const time = range(visit.start);
  const people = peopleOf(visit, staff);
  const what = visit.items.map(nameOf).join(", ");
  return (
    <View>
      {first ? null : <Divider inset={0} />}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[
          visit.customer.name,
          time.primary,
          what,
          visit.status !== "CONFIRMED" ? t(`status.${visit.status}`) : "",
        ]
          .filter(Boolean)
          .join(", ")}
        onPress={onPress}
        style={({ pressed }) => ({
          flexDirection: "row",
          alignItems: "flex-start",
          gap: space[4],
          minHeight: 56,
          paddingVertical: space[4],
          backgroundColor: pressed ? colors.surfacePressed : "transparent",
        })}
      >
        <View style={{ width: 88, gap: space[0.5] }}>
          <Text role="labelStrong" numeric>
            {time.primary}
          </Text>
          {time.secondary ? (
            <Text role="caption" tone="muted" numeric>
              {time.secondary}
            </Text>
          ) : null}
        </View>
        <View style={{ flex: 1, gap: space[1] }}>
          <Text role="body">{visit.customer.name}</Text>
          <Text role="bodySmall" tone="muted">
            {[what, people ? t("mobile.today.withStaff", { name: people }) : ""]
              .filter(Boolean)
              .join(" · ")}
          </Text>
          {visit.status !== "CONFIRMED" ? (
            <View style={{ marginTop: space[1] }}>
              <StatusLabel tone={statusTone(visit.status)} label={t(`status.${visit.status}`)} />
            </View>
          ) : null}
        </View>
        <View style={{ height: 24, justifyContent: "center" }}>
          <Icon name="chevron" size="sm" tone="textMuted" />
        </View>
      </Pressable>
    </View>
  );
}
