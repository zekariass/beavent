import { borderWidth, radius, size as sizes, space } from "@beavent/ui";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import { Pressable, TextInput, View } from "react-native";

import { useApp } from "../app-context";

import { Text } from "./text";

/**
 * Code entry (Figma Selection and code entry › Code cells): one 48 × 56 cell per digit, the next empty cell outlined in
 * primary with a caret, all cells outlined in danger on `error`. A single hidden input collects the digits, so paste and
 * the iOS/Android one-time-code suggestion work. `label` is the spoken name ("Six-digit code").
 */
export function CodeCells({
  value,
  onChangeText,
  length = 6,
  error,
  label,
  autoFocus,
  onComplete,
}: {
  value: string;
  onChangeText: (value: string) => void;
  length?: number;
  error?: boolean;
  label: string;
  autoFocus?: boolean;
  onComplete?: (value: string) => void;
}) {
  const { colors } = useApp();
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const [focused, setFocused] = useState(!!autoFocus);
  const active = Math.min(value.length, length - 1);
  useEffect(() => {
    if (value.length === length) onComplete?.(value);
    // onComplete is called once per completed value; callers pass inline functions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, length]);
  return (
    <View style={{ alignSelf: "flex-start" }}>
      <Pressable
        accessibilityRole="none"
        importantForAccessibility="no-hide-descendants"
        onPress={() => input.current?.focus()}
        style={{ flexDirection: "row", gap: space[2] }}
      >
        {Array.from({ length }, (_, i) => {
          const digit = value[i];
          const current = focused && i === active && !error;
          const outline = error || current;
          return (
            <View
              key={i}
              style={{
                width: sizes.codeCell.width,
                height: sizes.codeCell.height,
                borderRadius: radius.lg,
                borderWidth: outline ? borderWidth.focus : borderWidth.input,
                borderColor: error ? colors.danger : current ? colors.primary : colors.border,
                backgroundColor: colors.surfaceRaised,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              {digit ? (
                <Text role="title1" numeric>
                  {digit}
                </Text>
              ) : current ? (
                <View style={{ width: 2, height: 24, backgroundColor: colors.primary }} />
              ) : null}
            </View>
          );
        })}
      </Pressable>
      <TextInput
        ref={input}
        accessibilityLabel={label}
        value={value}
        onChangeText={(text) => onChangeText(text.replace(/\D/g, "").slice(0, length))}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        autoFocus={autoFocus}
        keyboardType="number-pad"
        textContentType="oneTimeCode"
        autoComplete="sms-otp"
        maxLength={length}
        caretHidden
        selectionColor="transparent"
        style={{
          position: "absolute",
          width: "100%",
          height: "100%",
          color: "transparent",
          opacity: 0.02,
        }}
      />
    </View>
  );
}
