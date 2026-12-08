import { Divider, Icon, Text } from "@beavent/native";
import { space } from "@beavent/ui";
import { Pressable, View } from "react-native";

/**
 * A row of a plain list (DD9: rows with dividers, no cards): a label, a caption under it and a figure at the end; with
 * `onPress` it is a link with a chevron. The divider is above the row, so a list ends with one `<Divider inset={0} />`.
 */
export function Line({
  label,
  caption,
  value,
  valueCaption,
  strong,
  tone,
  onPress,
  accessibilityLabel,
}: {
  label: string;
  caption?: string | undefined;
  value?: string | undefined;
  valueCaption?: string | undefined;
  strong?: boolean;
  tone?: "default" | "danger" | "muted";
  onPress?: () => void;
  accessibilityLabel?: string;
}) {
  const body = (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: space[4],
        paddingVertical: space[3],
        minHeight: 56,
      }}
    >
      <View style={{ flex: 1, gap: space[1] }}>
        <Text role={strong ? "labelStrong" : "body"} tone={tone ?? "default"}>
          {label}
        </Text>
        {caption ? (
          <Text role="caption" tone="muted" numeric>
            {caption}
          </Text>
        ) : null}
      </View>
      {value ? (
        <View style={{ alignItems: "flex-end", gap: space[1] }}>
          <Text role={strong ? "labelStrong" : "body"} numeric>
            {value}
          </Text>
          {valueCaption ? (
            <Text role="caption" tone="muted">
              {valueCaption}
            </Text>
          ) : null}
        </View>
      ) : null}
      {onPress ? <Icon name="chevron" size="sm" tone="textMuted" /> : null}
    </View>
  );
  return (
    <View>
      <Divider inset={0} />
      {onPress ? (
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={accessibilityLabel}
          onPress={onPress}
        >
          {body}
        </Pressable>
      ) : (
        <View accessible accessibilityLabel={accessibilityLabel}>
          {body}
        </View>
      )}
    </View>
  );
}
