import { Text, useApp } from "@beavent/native";
import { space } from "@beavent/ui";
import { formatDuration } from "@beavent/i18n";
import { Pressable, View } from "react-native";

import { PlaceImage } from "@/components/marketplace/place-image";
import { RatingLine } from "@/components/reviews/rating-line";
import { fromPriceText, type VendorCard as Vendor } from "@/vendors/model";

/**
 * A vendor in a list (V-02): the cover photo, name and rating, where it is, and the all-in "from" price. Image-led and
 * tappable, so a card; no border or background (DD9). Nothing is saved from here: vendors have no heart yet.
 */
export function VendorCard({ vendor, onPress }: { vendor: Vendor; onPress: () => void }) {
  const { t, language } = useApp();
  const where = [vendor.area, vendor.landmark].filter(Boolean).join(" · ");
  const from = fromPriceText(vendor.fromPrice, vendor.fromPricing, language, t);
  const reply = vendor.typicalReplyMinutes
    ? t("eventServices.reply", { time: formatDuration(vendor.typicalReplyMinutes, t) })
    : null;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={[vendor.name, where, from].filter(Boolean).join(", ")}
      onPress={onPress}
      style={({ pressed }) => ({ gap: space[2], opacity: pressed ? 0.8 : 1 })}
    >
      <PlaceImage
        uri={vendor.coverUrl ?? vendor.logoUrl}
        name={vendor.name}
        width="100%"
        aspectRatio={16 / 10}
      />
      <View style={{ gap: space[1] }}>
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: space[2] }}>
          <Text role="title2" lines={2} style={{ flex: 1 }}>
            {vendor.name}
          </Text>
          <RatingLine average={vendor.rating} count={vendor.reviewCount} />
        </View>
        {where ? (
          <Text role="label" tone="muted" lines={1}>
            {where}
          </Text>
        ) : null}
        {from ? <Text role="label">{from}</Text> : null}
        {reply ? (
          <Text role="label" tone="muted">
            {reply}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}
