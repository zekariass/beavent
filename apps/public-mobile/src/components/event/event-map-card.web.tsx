import { Button, Text, useApp } from "@beavent/native";
import { space } from "@beavent/ui";
import { Linking, View } from "react-native";

import type { EventMapCardProps } from "./event-map-card";

/**
 * The browser build of "where the event is": the native map module does not exist there, so the card is the venue, its
 * landmark-first address and the Directions link that opens a maps site (`directions`). On the phone the same card also
 * shows the map picture (`event-map-card.tsx`).
 */
export function EventMapCard({ name, where, directions }: EventMapCardProps) {
  const { t } = useApp();
  return (
    <View style={{ flexDirection: "row", alignItems: "flex-start", gap: space[3] }}>
      <View style={{ flex: 1, gap: space[1] }}>
        <Text role="bodyStrong">{name}</Text>
        {where ? (
          <Text role="label" tone="muted">
            {where}
          </Text>
        ) : null}
      </View>
      {directions ? (
        <Button
          flush="end"
          variant="tertiary"
          size="sm"
          label={t("venue.directions")}
          accessibilityLabel={t("event.map.open", { name })}
          onPress={() => void Linking.openURL(directions).catch(() => undefined)}
        />
      ) : null}
    </View>
  );
}
