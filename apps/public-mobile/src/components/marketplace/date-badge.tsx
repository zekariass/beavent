import { Text, useApp } from "@beavent/native";
import { formatMonthDay } from "@beavent/calendar";
import { radius, space } from "@beavent/ui";
import { calendarLanguage, localDateOf } from "@beavent/venue";
import { View } from "react-native";

/**
 * The date of an event on its photo (Figma Cards › Event card): month small, day large, on a raised chip in the top
 * corner. `startsAt` is the instant, `timeZone` the event's zone. Decorative: the lines under the photo say the date.
 */
export function DateBadge({ startsAt, timeZone }: { startsAt: string; timeZone: string }) {
  const { colors, language, display } = useApp();
  const [year, month, day] = localDateOf(startsAt, timeZone).split("-").map(Number) as [
    number,
    number,
    number,
  ];
  // The month and the day in the calendar the person reads (Ethiopian or Gregorian), not always the Gregorian one.
  const { month: monthName, day: d } = formatMonthDay(
    { year, month, day },
    display.calendar,
    calendarLanguage(language),
  );
  return (
    <View
      accessible={false}
      aria-hidden
      style={{
        minWidth: 48,
        alignItems: "center",
        paddingHorizontal: space[2],
        paddingVertical: space[1],
        borderRadius: radius.md,
        backgroundColor: colors.surfaceRaised,
      }}
    >
      <Text role="caption" tone="primary">
        {monthName}
      </Text>
      <Text role="title1" numeric>
        {d}
      </Text>
    </View>
  );
}
