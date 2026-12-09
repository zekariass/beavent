import { WEEKDAYS } from "@beavent/calendar";
import { Text, useApp } from "@beavent/native";
import { radius, size as sizes, space } from "@beavent/ui";
import { calendarLanguage } from "@beavent/venue";
import { Pressable, View } from "react-native";

import { stripDays } from "@/logic/today";

/** ISO weekday index (0 = Monday) of a local date. */
export const weekdayIndex = (date: string): number => {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
};

/**
 * The seven days around the chosen one (BZ2), each a 48 dp target: the chosen day is filled, today's number is
 * primary. The accessibility label is the full date, so the abbreviation is only for the eye.
 */
export function DayStrip({
  date,
  today,
  onChange,
  addDays,
  label,
}: {
  date: string;
  today: string;
  onChange: (next: string) => void;
  addDays: (d: string, n: number) => string;
  /** The spoken name of a date ("Friday, 4 December"). */
  label: (d: string) => string;
}) {
  const { colors, language } = useApp();
  const names = WEEKDAYS[calendarLanguage(language)];
  const short = (d: string) => {
    const full = names[weekdayIndex(d)] ?? "";
    // Three letters in Latin script, two Ethiopic letters (ማክ, ረቡ, ሐሙ…): the day number carries the rest.
    return language === "am" ? [...full].slice(0, 2).join("") : full.slice(0, 3);
  };
  return (
    <View style={{ flexDirection: "row", gap: space[1] }}>
      {stripDays(date, addDays).map((d) => {
        const selected = d === date;
        return (
          <Pressable
            key={d}
            accessibilityRole="button"
            accessibilityLabel={label(d)}
            accessibilityState={{ selected }}
            onPress={() => onChange(d)}
            style={({ pressed }) => ({
              flex: 1,
              minHeight: sizes.touchTarget + space[2],
              alignItems: "center",
              justifyContent: "center",
              borderRadius: radius.lg,
              backgroundColor: selected
                ? colors.primary
                : pressed
                  ? colors.surfacePressed
                  : colors.surface,
            })}
          >
            <Text role="caption" tone={selected ? "onPrimary" : "muted"} lines={1}>
              {short(d)}
            </Text>
            <Text
              role="labelStrong"
              numeric
              tone={selected ? "onPrimary" : d === today ? "primary" : "default"}
            >
              {Number(d.slice(8))}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
