import type { Schemas } from "@beavent/api-client";
import { Divider, Text, useApp } from "@beavent/native";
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

/**
 * One visit in a plain list (DD9: rows with dividers): the time in the location's zone (and Ethiopian time for Amharic
 * readers), who, what and with whom, and the status when it is not simply confirmed. The divider is above the row.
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
  const time = range(visit.start, visit.end);
  const needsAnswer = visit.status === "REQUESTED";
  return (
    <View>
      {first ? null : <Divider inset={0} />}
      <Pressable
        accessibilityRole="button"
        onPress={onPress}
        style={({ pressed }) => ({
          flexDirection: "row",
          gap: space[4],
          minHeight: 56,
          paddingVertical: space[3],
          backgroundColor: pressed ? colors.surfacePressed : "transparent",
        })}
      >
        <View style={{ width: 120 }}>
          <Text role="label" numeric>
            {time.standard}
          </Text>
          {time.ethiopian ? (
            <Text role="caption" tone="muted">
              {time.ethiopian}
            </Text>
          ) : null}
        </View>
        <View style={{ flex: 1, gap: space[1] }}>
          <Text role="bodyStrong">{visit.customer.name}</Text>
          <Text role="caption" tone="muted">
            {[visit.items.map(nameOf).join(", "), peopleOf(visit, staff)]
              .filter(Boolean)
              .join(" · ")}
          </Text>
          {visit.status !== "CONFIRMED" ? (
            <Text role={needsAnswer ? "label" : "caption"} tone={needsAnswer ? "default" : "muted"}>
              {t(`status.${visit.status}`)}
            </Text>
          ) : null}
        </View>
      </Pressable>
    </View>
  );
}
