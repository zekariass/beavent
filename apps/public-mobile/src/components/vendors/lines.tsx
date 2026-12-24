import { Divider, Text } from "@beavent/native";
import { layout, space } from "@beavent/ui";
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
      style={{
        flexDirection: "row",
        alignItems: "flex-start",
        gap: space[4],
        paddingVertical: space[1],
      }}
    >
      <Text role="body" tone="muted" style={{ flex: 1 }}>
        {label}
      </Text>
      {/* The value sits at the end of the row (left in a right-to-left language): a box at the end, not `textAlign: "right"`. */}
      <View style={{ flexShrink: 1, maxWidth: "60%", alignItems: "flex-end" }}>
        <Text role={strong ? "bodyStrong" : "body"} numeric>
          {value}
        </Text>
      </View>
    </View>
  );
}

/** A hairline inside the gutters on both sides (the rows of V-01 and V-05 sit on the page itself, DD9). */
export function InsetDivider() {
  return (
    <View style={{ marginEnd: layout.gutter }}>
      <Divider inset={layout.gutter} />
    </View>
  );
}
