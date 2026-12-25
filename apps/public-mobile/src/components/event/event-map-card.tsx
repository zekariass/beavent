import { Button, Text, useApp } from "@beavent/native";
import { radius, space } from "@beavent/ui";
import { AppleMaps, GoogleMaps } from "expo-maps";
import { Linking, Platform, Pressable, View } from "react-native";

export interface EventMapCardProps {
  name: string;
  where: string;
  pin: { latitude: number; longitude: number } | null;
  /** The address of the phone's maps app with the venue, or `null` when there is nothing to look for. */
  directions: string | null;
}

/** The picture of where the event is: a small map with the pin, tapped to open the phone's maps app. */
const MAP_HEIGHT = 168;

/**
 * Where the event is (frame B4, W15): a map with the venue's pin, the venue and its landmark-first address beside a
 * Directions action. The map is a picture here: it does not scroll under the finger (the page does); tapping it, or
 * "Directions", opens the phone's maps app (`directions`). Without coordinates there is no map, only the address and the
 * action (a search of the name). `pin` is `null` then.
 */
export function EventMapCard({ name, where, pin, directions }: EventMapCardProps) {
  const { t, colors } = useApp();
  const open = () => {
    if (directions) void Linking.openURL(directions).catch(() => undefined);
  };
  const camera = pin ? { coordinates: pin, zoom: 15 } : null;
  return (
    <View style={{ gap: space[3] }}>
      {camera && pin ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("event.map.open", { name })}
          disabled={!directions}
          onPress={open}
          style={{
            height: MAP_HEIGHT,
            borderRadius: radius.lg,
            overflow: "hidden",
            backgroundColor: colors.surface,
          }}
        >
          {/* A picture: the touches go to the Pressable, not to the map. */}
          <View pointerEvents="none" style={{ flex: 1 }}>
            {Platform.OS === "ios" ? (
              <AppleMaps.View
                style={{ flex: 1 }}
                cameraPosition={camera}
                uiSettings={{ myLocationButtonEnabled: false, compassEnabled: false }}
                markers={[
                  { id: "event", coordinates: pin, title: name, tintColor: colors.primary },
                ]}
              />
            ) : (
              <GoogleMaps.View
                style={{ flex: 1 }}
                cameraPosition={camera}
                uiSettings={{
                  myLocationButtonEnabled: false,
                  zoomControlsEnabled: false,
                  scrollGesturesEnabled: false,
                  zoomGesturesEnabled: false,
                  rotationGesturesEnabled: false,
                  tiltGesturesEnabled: false,
                }}
                markers={[{ id: "event", coordinates: pin, title: name }]}
              />
            )}
          </View>
        </Pressable>
      ) : null}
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
            onPress={open}
          />
        ) : null}
      </View>
    </View>
  );
}
