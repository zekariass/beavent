import { scriptOf } from "@beavent/i18n";
import { borderWidth, radius, size as sizes, space, textStyle } from "@beavent/ui";
import { useState } from "react";
import { TextInput, View, type TextInputProps } from "react-native";

import { ETHIOPIC_FAMILY, latinFamily } from "../constants/fonts";
import { useApp } from "../app-context";

import { Icon } from "./icon";
import { Text } from "./text";

export type TextFieldProps = Omit<TextInputProps, "style" | "placeholderTextColor"> & {
  /** Always-visible label above the field (no floating labels). */
  label: string;
  /** Helper text below the field. */
  helper?: string;
  error?: string | null;
  /** Fixed text before the input, split by a divider (a phone field's "+251"). */
  prefix?: string;
};

/**
 * Text input (Figma Components › Text field): label above, 52 dp raised field, hairline border (strong enough to see),
 * 2 dp primary outline on focus and danger outline on error, helper or error message below.
 */
export function TextField({
  label,
  helper,
  error,
  prefix,
  onFocus,
  onBlur,
  ...rest
}: TextFieldProps) {
  const { colors, language } = useApp();
  const [focused, setFocused] = useState(false);
  const script = scriptOf(language);
  const { fontSize } = textStyle("body", script);
  const disabled = rest.editable === false;
  const outline = error || focused;
  return (
    <View style={{ gap: space[2], alignSelf: "stretch" }}>
      <Text role="label">{label}</Text>
      <View
        style={{
          minHeight: sizes.input,
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: space[4] - (outline ? borderWidth.focus : borderWidth.input),
          borderRadius: radius.md,
          borderWidth: outline ? borderWidth.focus : borderWidth.input,
          borderColor: error ? colors.danger : focused ? colors.primary : colors.borderStrong,
          backgroundColor: disabled ? colors.surface : colors.surfaceRaised,
        }}
      >
        {prefix ? (
          <>
            <Text tone={disabled ? "subtle" : "default"} numeric>
              {prefix}
            </Text>
            <View
              style={{
                width: 1,
                alignSelf: "stretch",
                marginVertical: space[3],
                marginHorizontal: space[3],
                backgroundColor: colors.border,
              }}
            />
          </>
        ) : null}
        <TextInput
          accessibilityLabel={label}
          {...rest}
          onFocus={(event) => {
            setFocused(true);
            onFocus?.(event);
          }}
          onBlur={(event) => {
            setFocused(false);
            onBlur?.(event);
          }}
          placeholderTextColor={colors.textMuted}
          cursorColor={colors.primary}
          selectionColor={colors.primary}
          style={{
            flex: 1,
            minHeight: sizes.input,
            color: disabled ? colors.textSubtle : colors.text,
            fontSize,
            fontFamily: script === "Ethi" ? ETHIOPIC_FAMILY["400"] : latinFamily("sans", "400"),
          }}
        />
      </View>
      {error ? (
        <View
          style={{ flexDirection: "row", gap: space[1], alignItems: "center" }}
          accessibilityLiveRegion="polite"
        >
          <Icon name="error" size="sm" tone="danger" />
          <Text role="caption" tone="danger" style={{ flexShrink: 1 }}>
            {error}
          </Text>
        </View>
      ) : helper ? (
        <Text role="caption" tone="muted">
          {helper}
        </Text>
      ) : null}
    </View>
  );
}
