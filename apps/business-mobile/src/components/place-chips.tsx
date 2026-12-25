import { Chip, Text, useApp } from "@beavent/native";
import { space } from "@beavent/ui";
import { View } from "react-native";

import { chooseLocation, type Workspace } from "@/hooks/use-workspace";
import { hasChoice } from "@/logic/workspace";

/**
 * Which place of the business this screen works in. Shown only when the business has more than one active place; the
 * choice is the same on every screen (Today, Calendar, Sales, the cash drawer, walk-ins) and is kept on the phone.
 */
export function PlaceChips({ workspace }: { workspace: Workspace }) {
  const { t } = useApp();
  if (workspace.state !== "ready" || !hasChoice(workspace.locations)) return null;
  return (
    <View style={{ gap: space[2] }}>
      <Text role="label" tone="muted">
        {t("portal.calendar.location")}
      </Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[2] }}>
        {workspace.locations.map((place) => (
          <Chip
            key={place.id}
            label={place.name}
            selected={place.id === workspace.location.id}
            onPress={() => chooseLocation(place.id)}
          />
        ))}
      </View>
    </View>
  );
}
