import { Text, useApp } from "@beavent/native";
import { radius, space } from "@beavent/ui";
import { localDateOf } from "@beavent/venue";
import { View } from "react-native";

/**
 * The date of an event on its photo (Figma Cards › Event card): month small, day large, on a raised chip in the top
 * corner. `startsAt` is the instant, `timeZone` the event's zone. Decorative: the lines under the photo say the date.
 */
export function DateBadge({ startsAt, timeZone }: { startsAt: string; timeZone: string }) {
  const { colors, language } = useApp();
  const [y, m, d] = localDateOf(startsAt, timeZone).split("-").map(Number) as [
    number,
    number,
    number,
  ];
  let month = "";
  try {
    month = new Intl.DateTimeFormat(language === "am" ? "am" : "en", {
      month: "short",
      timeZone: "UTC",
    }).format(Date.UTC(y, m - 1, d));
  } catch {
    month = new Intl.DateTimeFormat("en", { month: "short", timeZone: "UTC" }).format(
      Date.UTC(y, m - 1, d),
    );
  }
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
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
        {month}
      </Text>
      <Text role="title1" numeric>
        {d}
      </Text>
    </View>
  );
}
