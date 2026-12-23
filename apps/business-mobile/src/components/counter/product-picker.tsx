import type { Schemas } from "@beavent/api-client";
import { Divider, Text, selectionFeedback, useApp } from "@beavent/native";
import { borderWidth, radius, size, space } from "@beavent/ui";
import { price } from "@beavent/venue";
import { Pressable, View } from "react-native";

/** One thing that can be sold at the counter: a variant of a product, with what is in stock. */
export interface Sellable {
  variantId: string;
  name: string;
  priceMinor: number;
  currency: string;
  /** In stock; null when the product's stock is not counted. */
  onHand: number | null;
}

/** The active variants of the active products, named in the reader's language. */
export function sellables(products: Schemas["Product"][], language: string): Sellable[] {
  return products
    .filter((p) => p.status === "ACTIVE")
    .flatMap((p) => {
      const base = p.name[language] ?? p.name.en ?? Object.values(p.name)[0] ?? "";
      return p.variants
        .filter((v) => v.status === "ACTIVE")
        .map((v) => ({
          variantId: v.id,
          name: v.label ? `${base} · ${v.label}` : base,
          priceMinor: v.priceMinor,
          currency: v.currency,
          onHand: p.trackInventory ? (v.onHand ?? 0) : null,
        }));
    });
}

export function Step({
  label,
  glyph,
  disabled,
  onPress,
}: {
  label: string;
  glyph: string;
  disabled: boolean;
  onPress: () => void;
}) {
  const { colors } = useApp();
  const bar = {
    backgroundColor: disabled ? colors.textSubtle : colors.text,
    borderRadius: radius.full,
  };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={() => {
        selectionFeedback();
        onPress();
      }}
      style={({ pressed }) => ({
        width: size.touchTarget,
        height: size.touchTarget,
        borderRadius: radius.full,
        borderWidth: borderWidth.input,
        borderColor: colors.borderStrong,
        backgroundColor: pressed ? colors.surfacePressed : colors.surfaceRaised,
        alignItems: "center",
        justifyContent: "center",
      })}
    >
      {/* Drawn as bars: the Ethiopic font has no U+2212, so the minus fell back to a thinner hyphen in Amharic. */}
      <View
        accessibilityElementsHidden
        importantForAccessibility="no"
        style={{
          width: space[4],
          height: space[4],
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <View style={[bar, { width: space[4], height: 2 }]} />
        {glyph === "+" ? (
          <View style={[bar, { position: "absolute", width: 2, height: space[4] }]} />
        ) : null}
      </View>
    </Pressable>
  );
}

/** Goods to sell: a row for each with its price, what is in stock and a stepper (rows with dividers, DD9). */
export function ProductPicker({
  items,
  quantities,
  onChange,
}: {
  items: Sellable[];
  quantities: Record<string, number>;
  onChange: (variantId: string, quantity: number) => void;
}) {
  const { t, language } = useApp();
  return (
    <View>
      {items.map((i, k) => {
        const count = quantities[i.variantId] ?? 0;
        return (
          <View key={i.variantId}>
            {k > 0 && <Divider inset={0} />}
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: space[3],
                paddingVertical: space[3],
              }}
            >
              <View style={{ flex: 1, gap: space[1] }}>
                <Text role="body">{i.name}</Text>
                <Text role="bodySmall" tone="muted" numeric>
                  {price(i.priceMinor, i.currency, language)}
                  {i.onHand !== null ? ` · ${t("sell.stock", { count: String(i.onHand) })}` : ""}
                </Text>
              </View>
              <View style={{ flexDirection: "row", alignItems: "center", gap: space[2] }}>
                <Step
                  label={t("sell.remove", { name: i.name })}
                  glyph="−"
                  disabled={count === 0}
                  onPress={() => onChange(i.variantId, count - 1)}
                />
                <View style={{ minWidth: space[6], alignItems: "center" }}>
                  <Text role="bodyStrong" numeric>
                    {String(count)}
                  </Text>
                </View>
                <Step
                  label={t("sell.add", { name: i.name })}
                  glyph="+"
                  disabled={count >= (i.onHand ?? 999)}
                  onPress={() => onChange(i.variantId, count + 1)}
                />
              </View>
            </View>
          </View>
        );
      })}
    </View>
  );
}
