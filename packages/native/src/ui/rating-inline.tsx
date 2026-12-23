import { space } from "@beavent/ui";
import { View } from "react-native";

import { Icon } from "./icon";
import { Text } from "./text";

/**
 * Rating (Figma Components › Rating): the star in the accent colour, the average in bold and the review count muted in
 * brackets. Pass the numbers already formatted for the language (`value="4.9"`, `count="312"`); `label` is the spoken
 * form ("4.9 out of 5, 312 reviews"). The accent star counts toward the one champagne use per screen: on a screen of
 * many ratings (a results list) keep the star but use no other accent.
 */
export function RatingInline({
  value,
  count,
  label,
  large,
}: {
  value: string;
  count?: string;
  label?: string;
  large?: boolean;
}) {
  return (
    <View
      accessible
      accessibilityLabel={label ?? (count ? `${value} (${count})` : value)}
      style={{ flexDirection: "row", alignItems: "center", gap: space[1] }}
    >
      <Icon name="starFilled" size="sm" tone="accent" />
      <Text role={large ? "bodyStrong" : "labelStrong"} numeric>
        {value}
      </Text>
      {count ? (
        <Text role={large ? "label" : "caption"} tone="muted" numeric>
          {`(${count})`}
        </Text>
      ) : null}
    </View>
  );
}
