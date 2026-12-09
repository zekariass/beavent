import { Text, useApp } from "@beavent/native";
import { space } from "@beavent/ui";
import { pick, type SearchItem } from "@beavent/venue";
import { Pressable, View } from "react-native";

import { eventLines } from "./event-text";
import { PlaceImage } from "./place-image";

const THUMB = 104;

/** One event in a result list (E-03 EventResultRow): picture, name, when, where and the price. A row, not a card (DD9). */
export function EventResultRow({ item, onOpen }: { item: SearchItem; onOpen: () => void }) {
  const { t, language } = useApp();
  const { when, where, price } = eventLines(item, language, t);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={[item.title, when, where, price].filter(Boolean).join(", ")}
      onPress={onOpen}
      style={({ pressed }) => ({
        flexDirection: "row",
        gap: space[4],
        paddingVertical: space[4],
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <PlaceImage
        uri={item.imageVariants.w320 ?? item.imageUrl}
        name={item.title}
        width={THUMB}
        height={THUMB}
      />
      <View style={{ flex: 1, gap: space[1] }}>
        <Text role="bodyStrong" lines={2}>
          {item.title}
        </Text>
        {when ? (
          <Text role="label" lines={2}>
            {when}
          </Text>
        ) : null}
        {where ? (
          <Text role="label" tone="muted" lines={2}>
            {where}
          </Text>
        ) : null}
        <Text role="caption" tone="muted" lines={1}>
          {pick(item.category, language)}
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
