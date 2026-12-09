import { Text, selectionFeedback, useApp } from "@beavent/native";
import { radius, size, space } from "@beavent/ui";
import { Pressable, View } from "react-native";

/**
 * How many of a ticket type (frame B4): fewer, the number, more. Both buttons are 48 dp targets with a translated label
 * that names the ticket; the "more" button is the one filled control of the row, and a button that cannot be used is
 * shown muted and says so to screen readers.
 */
export function QuantityStepper({
  name,
  value,
  canMore,
  onFewer,
  onMore,
}: {
  name: string;
  value: number;
  canMore: boolean;
  onFewer: () => void;
  onMore: () => void;
}) {
  const { t, colors } = useApp();
  const button = (
    glyph: string,
    label: string,
    enabled: boolean,
    filled: boolean,
    onPress: () => void,
  ) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !enabled }}
      disabled={!enabled}
      onPress={() => {
        selectionFeedback();
        onPress();
      }}
      style={({ pressed }) => ({
        width: size.touchTarget,
        height: size.touchTarget,
        borderRadius: radius.full,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: filled
          ? enabled
            ? pressed
              ? colors.primaryPressed
              : colors.primary
            : colors.surface
          : pressed
            ? colors.surfacePressed
            : colors.surface,
        opacity: enabled ? 1 : 0.45,
      })}
    >
      <Text role="title2" tone={filled && enabled ? "onPrimary" : "default"}>
        {glyph}
      </Text>
    </Pressable>
  );
  return (
    <View
      accessibilityRole="adjustable"
      accessibilityLabel={t("events.checkout.stepper", { name })}
      accessibilityValue={{ text: String(value) }}
      style={{ flexDirection: "row", alignItems: "center", gap: space[1] }}
    >
      {button("−", t("events.checkout.fewer", { name }), value > 0, false, onFewer)}
      <View style={{ minWidth: space[8], alignItems: "center" }}>
        <Text role="bodyStrong" numeric>
          {value}
        </Text>
      </View>
      {button("+", t("events.checkout.more", { name }), canMore, true, onMore)}
    </View>
  );
}
