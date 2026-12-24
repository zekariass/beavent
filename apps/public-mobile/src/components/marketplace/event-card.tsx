import { Text, useApp } from "@beavent/native";
import { space } from "@beavent/ui";
import { pick, type SearchItem, searchTitle } from "@beavent/venue";
import { Pressable, View } from "react-native";

import { DateBadge } from "./date-badge";
import { eventLines } from "./event-text";
import { HeartButton } from "./heart-button";
import { PlaceImage } from "./place-image";

export const EVENT_CARD_WIDTH = 272;

/**
 * An event in a rail (E-01 EventCard, Figma Cards › Event card Rail): image-led and tappable, so a card; the date on the
 * photo, the heart on the other corner, then name, when and where, and the price. No border or background (DD9).
 */
export function EventCard({
  item,
  onPress,
  heart,
}: {
  item: SearchItem;
  onPress: () => void;
  heart?: { saved: boolean; onToggle: () => void };
}) {
  const { t, language, display } = useApp();
  const title = searchTitle(item, language);
  const { when, where, price } = eventLines(item, language, t, display);
  return (
    <View style={{ width: EVENT_CARD_WIDTH }}>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={[title, when, where, price].filter(Boolean).join(", ")}
        onPress={onPress}
        style={({ pressed }) => ({ gap: space[2], opacity: pressed ? 0.8 : 1 })}
      >
        <PlaceImage
          uri={item.imageVariants.w960 ?? item.imageUrl}
          name={title}
          width={EVENT_CARD_WIDTH}
          aspectRatio={16 / 10}
        />
        <View style={{ gap: space[1] }}>
          <Text role="title2" lines={2}>
            {title}
          </Text>
          {when ? (
            <Text role="label" tone="muted" lines={2}>
              {when}
            </Text>
          ) : null}
          <Text role="label" tone="muted" lines={1}>
            {[pick(item.category, language), where].filter(Boolean).join(" · ")}
          </Text>
          {price ? (
            <Text role="labelStrong" lines={1}>
              {price}
            </Text>
          ) : null}
        </View>
      </Pressable>
      {item.nextStartsAt && item.timezone ? (
        <View pointerEvents="none" style={{ position: "absolute", top: space[2], start: space[2] }}>
          <DateBadge startsAt={item.nextStartsAt} timeZone={item.timezone} />
        </View>
      ) : null}
      {heart && item.eventId ? (
        <View style={{ position: "absolute", top: space[1], end: space[1] }}>
          <HeartButton name={title} saved={heart.saved} onPress={heart.onToggle} onImage />
        </View>
      ) : null}
    </View>
  );
}
