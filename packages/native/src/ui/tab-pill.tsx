import { gradient, radius, space } from "@beavent/ui";
import { LinearGradient } from "expo-linear-gradient";
import { StyleSheet, View } from "react-native";

import { Icon, type IconName } from "./icon";

/**
 * The icon of a tab: when active, on the brand gradient pill (56 × 32) with a white icon; otherwise a muted icon on
 * nothing. Shared by the native tab bar and the web top bar's counterpart.
 */
export function TabIcon({ icon, active }: { icon: IconName; active: boolean }) {
  return (
    <View
      style={{
        width: 56,
        height: 32,
        borderRadius: radius.full,
        overflow: "hidden",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {active && (
        <LinearGradient
          colors={gradient.colors}
          locations={gradient.locations}
          start={gradient.horizontal.start}
          end={gradient.horizontal.end}
          style={StyleSheet.absoluteFill}
        />
      )}
      <Icon name={icon} tone={active ? "onGradient" : "textMuted"} />
    </View>
  );
}

export const TAB_GAP = space[1];
