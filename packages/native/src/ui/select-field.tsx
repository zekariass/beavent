import { borderWidth, radius, size as sizes, space } from "@beavent/ui";
import { Pressable, View } from "react-native";

import { useApp } from "../app-context";

import { Icon } from "./icon";
import { Text } from "./text";

/**
 * A field that opens a list to choose from (Figma B-WI-01: Person, Service): label above like `TextField`, the chosen
 * value and a chevron inside a 52 dp raised field. The list itself is a `BottomSheet` of `OptionRow`s the screen owns.
 */
export function SelectField({
  label,
  value,
  placeholder,
  onPress,
  disabled,
}: {
  label: string;
  value: string | null;
  placeholder?: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  const { colors } = useApp();
  return (
    <View style={{ gap: space[2], alignSelf: "stretch" }}>
      <Text role="label">{label}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${value ?? placeholder ?? ""}`}
        disabled={disabled}
        onPress={onPress}
        style={({ pressed }) => ({
          minHeight: sizes.input,
          flexDirection: "row",
          alignItems: "center",
          gap: space[3],
          paddingHorizontal: space[4] - borderWidth.input,
          borderRadius: radius.md,
          borderWidth: borderWidth.input,
          borderColor: colors.borderStrong,
          backgroundColor: disabled
            ? colors.surface
            : pressed
              ? colors.surfacePressed
              : colors.surfaceRaised,
        })}
      >
        <Text style={{ flex: 1 }} tone={value ? "default" : "muted"} lines={1}>
          {value ?? placeholder ?? ""}
        </Text>
        <Icon name="chevronDown" size="sm" tone="textMuted" />
      </Pressable>
    </View>
  );
}
