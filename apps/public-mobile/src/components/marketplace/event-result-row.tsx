import { Button, Text, useApp } from "@beavent/native";
import { space } from "@beavent/ui";
import { pick, type SearchItem, searchTitle } from "@beavent/venue";
import { Pressable, View } from "react-native";

import { eventLines } from "./event-text";
import { HeartButton } from "./heart-button";
import { PlaceImage } from "./place-image";

const THUMB = 104;

/**
 * One event in a result list (E-03 EventResultRow): picture, name, when, where and the price. A row, not a card (DD9).
 * On the Saved tab it also carries the heart (`heart`), turns muted once the event is over (`past`) and, after the
 * heart took it off, says so with an Undo (`removed`).
 */
export function EventResultRow({
  item,
  onOpen,
  heart,
  past,
  removed,
}: {
  item: SearchItem;
  onOpen: () => void;
  heart?: { saved: boolean; onToggle: () => void };
  past?: boolean;
  removed?: boolean;
}) {
  const { t, language, display } = useApp();
  const title = searchTitle(item, language);
  const { when, where, price } = eventLines(item, language, t, display);
  const tone = past ? "muted" : undefined;
  return (
    <View style={{ paddingVertical: space[4], gap: space[2] }}>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={[title, when, where, price].filter(Boolean).join(", ")}
        onPress={onOpen}
        style={({ pressed }) => ({
          flexDirection: "row",
          gap: space[4],
          opacity: pressed ? 0.8 : 1,
        })}
      >
        <View style={{ opacity: past ? 0.5 : 1 }}>
          <PlaceImage
            uri={item.imageVariants.w320 ?? item.imageUrl}
            name={title}
            width={THUMB}
            height={THUMB}
          />
        </View>
        <View style={{ flex: 1, gap: space[1] }}>
          <View style={{ flexDirection: "row", alignItems: "flex-start", gap: space[2] }}>
            <Text role="bodyStrong" tone={tone} lines={2} style={{ flex: 1 }}>
              {title}
            </Text>
            {heart && item.eventId ? (
              <View style={{ marginTop: -space[3], marginEnd: -space[3] }}>
                <HeartButton name={title} saved={heart.saved} onPress={heart.onToggle} />
              </View>
            ) : null}
          </View>
          {when ? (
            <Text role="label" tone={tone} lines={2}>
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
            <Text role="label" tone={tone} lines={1}>
              {price}
            </Text>
          ) : null}
        </View>
      </Pressable>
      {removed && heart ? (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingStart: THUMB + space[4],
          }}
        >
          <Text role="label" tone="muted" style={{ flex: 1 }}>
            {t("saved.ev.removed")}
          </Text>
          <Button
            flush="end"
            variant="tertiary"
            size="sm"
            label={t("saved.ev.undo")}
            onPress={heart.onToggle}
          />
        </View>
      ) : null}
    </View>
  );
}
