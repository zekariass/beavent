import type { StyleSpecification } from "maplibre-gl";

/**
 * Where the map's tiles come from. Set `NEXT_PUBLIC_MAP_STYLE_URL` to a MapLibre style (the chosen provider's, with
 * its key). Without it, OpenStreetMap's public tiles are used, which is for development only: their usage policy
 * does not allow production traffic (decision G8).
 */
export const MAP_STYLE: string | StyleSpecification = process.env.NEXT_PUBLIC_MAP_STYLE_URL ?? {
  version: 8,
  sources: {
    osm: {
      type: "raster",
      tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
      tileSize: 256,
      maxzoom: 19,
      attribution: "© OpenStreetMap contributors",
    },
  },
  layers: [{ id: "osm", type: "raster", source: "osm" }],
};

/** The map's own texts (zoom buttons, the two-finger hint) in the reader's language: MapLibre ships English only. */
export function mapLocale(
  t: (
    key:
      "map.zoomIn" | "map.zoomOut" | "map.gestureWindows" | "map.gestureMac" | "map.gestureMobile",
  ) => string,
): Record<string, string> {
  return {
    "NavigationControl.ZoomIn": t("map.zoomIn"),
    "NavigationControl.ZoomOut": t("map.zoomOut"),
    "CooperativeGesturesHandler.WindowsHelpText": t("map.gestureWindows"),
    "CooperativeGesturesHandler.MacHelpText": t("map.gestureMac"),
    "CooperativeGesturesHandler.MobileHelpText": t("map.gestureMobile"),
  };
}
