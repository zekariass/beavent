import { Text } from "@beavent/native";
import { space } from "@beavent/ui";
import { View } from "react-native";

/** A label with what it comes to on the same line (V-06 and V-07): the label muted at the start, the value strong at the end. */
export function Fact({
  label,
  value,
  strong = true,
}: {
  label: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <View
      accessible
      accessibilityLabel={`${label}: ${value}`}
      style={{ flexDirection: "row", alignItems: "flex-start", gap: space[4], paddingVertical: space[1] }}
    >
      <Text role="body" tone="muted" style={{ flex: 1 }}>
        {label}
      </Text>
      <Text
        role={strong ? "bodyStrong" : "body"}
        numeric
        style={{ flexShrink: 1, maxWidth: "60%", textAlign: "right" }}
      >
        {value}
      </Text>
    </View>
  );
}
