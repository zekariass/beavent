import { scriptOf } from "@beavent/i18n";
import { borderWidth, radius, size as sizes, space, textStyle } from "@beavent/ui";
import { useState } from "react";
import { Platform, Pressable, TextInput, View } from "react-native";

import { ETHIOPIC_FAMILY, latinFamily } from "../constants/fonts";
import { useApp } from "../app-context";

import { Icon } from "./icon";
import { Text } from "./text";

const FIELD = {
  minHeight: sizes.input,
  borderRadius: radius.lg,
  flexDirection: "row",
  alignItems: "center",
  gap: space[3],
  paddingHorizontal: space[4],
} as const;

/**
 * Search field (Figma Components › Search bar). Without `onChangeText` it is the **entry**: a button that looks like the
 * field and opens search — the query (or the placeholder) on the first line, an optional summary ("Bole · Any time") on
 * the second, and an optional filter button at the end. With `onChangeText`, the **active** field: type, clear (×),
 * submit from the keyboard.
 */
export function SearchField({
  placeholder,
  value = "",
  subtitle,
  onChangeText,
  onSubmit,
  onPress,
  clearLabel,
  autoFocus,
  onFilterPress,
  filterLabel,
}: {
  placeholder: string;
  value?: string;
  /** Entry form: second line (place and time). */
  subtitle?: string;
  onChangeText?: (text: string) => void;
  onSubmit?: () => void;
  /** Entry form: opens search. */
  onPress?: () => void;
  /** Translated label of the clear button. */
  clearLabel?: string;
  autoFocus?: boolean;
  /** Entry form: opens the filters sheet. */
  onFilterPress?: () => void;
  /** Translated label of the filter button (required with `onFilterPress`). */
  filterLabel?: string;
}) {
  const { colors, language } = useApp();
  const [focused, setFocused] = useState(false);
  const script = scriptOf(language);
  const { fontSize } = textStyle("body", script);

  if (!onChangeText) {
    return (
      <View
        style={{
          ...FIELD,
          gap: space[2],
          paddingVertical: space[2],
          paddingEnd: onFilterPress ? space[2] : space[4],
          backgroundColor: colors.surface,
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={subtitle ? `${value || placeholder}, ${subtitle}` : placeholder}
          onPress={onPress}
          style={({ pressed }) => ({
            flex: 1,
            flexDirection: "row",
            alignItems: "center",
            gap: space[3],
            minHeight: sizes.touchTarget - space[2],
            opacity: pressed ? 0.7 : 1,
          })}
        >
          <Icon name="search" tone="text" />
          <View style={{ flex: 1 }}>
            <Text
              role={value ? "labelStrong" : "label"}
              tone={value ? "default" : "muted"}
              lines={1}
            >
              {value || placeholder}
            </Text>
            {subtitle ? (
              <Text role="caption" tone="muted" lines={1}>
                {subtitle}
              </Text>
            ) : null}
          </View>
        </Pressable>
        {onFilterPress ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={filterLabel}
            onPress={onFilterPress}
            hitSlop={space[1]}
            style={({ pressed }) => ({
              width: sizes.touchTarget - space[2],
              height: sizes.touchTarget - space[2],
              borderRadius: radius.md,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: pressed ? colors.surfacePressed : colors.surfaceRaised,
            })}
          >
            <Icon name="filters" size="sm" />
          </Pressable>
        ) : null}
      </View>
    );
  }
  return (
    <View
      style={{
        ...FIELD,
        backgroundColor: colors.surface,
        borderWidth: focused ? borderWidth.focus : 0,
        borderColor: colors.primary,
      }}
    >
      <Icon name="search" tone="textMuted" />
      <TextInput
        accessibilityLabel={placeholder}
        value={value}
        onChangeText={onChangeText}
        onSubmitEditing={onSubmit}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        placeholder={placeholder}
        placeholderTextColor={colors.textMuted}
        cursorColor={colors.primary}
        selectionColor={colors.primary}
        returnKeyType="search"
        autoFocus={autoFocus}
        autoCorrect={false}
        autoCapitalize="none"
        style={{
          flex: 1,
          minHeight: sizes.input,
          color: colors.text,
          fontSize,
          fontFamily: script === "Ethi" ? ETHIOPIC_FAMILY["400"] : latinFamily("sans", "400"),
          // The field's own border shows focus; the browser's outline would draw a second one.
          ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : {}),
        }}
      />
      {value.length > 0 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={clearLabel}
          onPress={() => onChangeText("")}
          hitSlop={space[3]}
        >
          <Icon name="close" tone="textMuted" />
        </Pressable>
      ) : null}
    </View>
  );
}
