import { Text, useApp } from "@beavent/native";
import { space } from "@beavent/ui";
import { pick, type SearchItem } from "@beavent/venue";
import { Pressable, View } from "react-native";

import { eventLines } from "./event-text";
import { PlaceImage } from "./place-image";

export const EVENT_CARD_WIDTH = 224;

/** An event in a rail (E-01 EventCard): image-led and tappable, so a card; no border or background (DD9). */
export function EventCard({ item, onPress }: { item: SearchItem; onPress: () => void }) {
  const { t, language } = useApp();
  const { when, where, price } = eventLines(item, language, t);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={[item.title, when, where, price].filter(Boolean).join(", ")}
      onPress={onPress}
      style={({ pressed }) => ({
        width: EVENT_CARD_WIDTH,
        gap: space[2],
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <PlaceImage
        uri={item.imageVariants.w960 ?? item.imageUrl}
        name={item.title}
        width={EVENT_CARD_WIDTH}
        aspectRatio={2 / 1}
      />
      <View style={{ gap: space[1] }}>
        {when ? (
          <Text role="labelStrong" lines={2}>
            {when}
          </Text>
        ) : null}
        <Text role="bodyStrong" lines={2}>
          {item.title}
        </Text>
        <Text role="label" tone="muted" lines={1}>
          {[pick(item.category, language), where].filter(Boolean).join(" · ")}
        </Text>
        {price ? (
          <Text role="label" lines={1}>
            {price}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}
