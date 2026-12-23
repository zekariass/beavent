import { Pressable, View } from "react-native";
import { Text, useApp } from "@beavent/native";
import { radius, size as sizes, space, type ColorToken } from "@beavent/ui";

import { useVendorFormat } from "@/components/vendors/format";
import { weekdayHeadings, type DayKind, type GridCell } from "@/logic/vendors";

/** The fill of each kind of day (Figma V-10): booked is a soft primary, fully booked the solid primary, closed a warm neutral. */
export const DAY_FILL: Record<DayKind, ColorToken | null> = {
  open: null,
  booked: "primarySubtle",
  full: "primary",
  closed: "surface",
};

/**
 * The month as a Monday-first grid of 48 dp days. A day with a booking is soft primary, a fully booked day solid primary,
 * a closed day a quiet neutral; today has an outline. The state is also in each day's spoken label and in the key under
 * the grid, so colour is never the only signal. Taps are for the screen to handle (a sheet with the day's details).
 */
export function MonthGrid({
  weeks,
  onPressDay,
}: {
  weeks: readonly (GridCell | null)[][];
  onPressDay: (cell: GridCell) => void;
}) {
  const { t, language } = useApp();
  const f = useVendorFormat();
  return (
    <View accessibilityRole="grid">
      <View style={{ flexDirection: "row" }}>
        {weekdayHeadings(language).map((letter, i) => (
          <View key={i} style={{ flex: 1, alignItems: "center", paddingBottom: space[2] }}>
            <Text role="caption" tone="muted">
              {letter}
            </Text>
          </View>
        ))}
      </View>
      {weeks.map((week, w) => (
        <View key={w} style={{ flexDirection: "row" }}>
          {week.map((cell, i) =>
            cell ? (
              <Cell
                key={cell.date}
                cell={cell}
                onPress={() => onPressDay(cell)}
                label={dayLabel(cell, f.shortDay(cell.date).primary, t)}
              />
            ) : (
              <View key={`blank-${i}`} style={{ flex: 1 }} />
            ),
          )}
        </View>
      ))}
    </View>
  );
}

function dayLabel(cell: GridCell, date: string, t: ReturnType<typeof useApp>["t"]): string {
  const state =
    cell.kind === "full"
      ? t("vendorConsole.availability.day.full")
      : cell.kind === "booked"
        ? t("vendorConsole.availability.day.booked", { count: cell.booked })
        : cell.kind === "closed"
          ? t("vendorConsole.availability.day.closed")
          : t("vendorConsole.availability.day.open");
  return `${date}, ${state}`;
}

function Cell({ cell, onPress, label }: { cell: GridCell; onPress: () => void; label: string }) {
  const { colors } = useApp();
  const fill = DAY_FILL[cell.kind];
  return (
    <View style={{ flex: 1, padding: 2 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={onPress}
        style={({ pressed }) => ({
          minHeight: sizes.touchTarget - 4,
          alignItems: "center",
          justifyContent: "center",
          borderRadius: radius.md,
          borderWidth: cell.today ? 1.5 : 0,
          borderColor: colors.primary,
          backgroundColor: fill ? colors[fill] : pressed ? colors.surfacePressed : "transparent",
        })}
      >
        <Text
          role={cell.kind === "open" ? "body" : "bodyStrong"}
          numeric
          tone={
            cell.kind === "full"
              ? "onPrimary"
              : cell.kind === "booked"
                ? "primary"
                : cell.kind === "closed" || cell.past
                  ? "subtle"
                  : "default"
          }
        >
          {String(cell.day)}
        </Text>
      </Pressable>
    </View>
  );
}
