"use client";

import { useEffect, useRef } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import type { Language } from "@beavent/i18n";
import { translator } from "@/lib/i18n";
import { MAP_STYLE, mapLocale } from "@/lib/map-style";

/**
 * Where an event is held, on a map (W15): the pin at the venue, zoomed to the street. Two fingers (or Ctrl and the
 * wheel) move it so the page still scrolls; the controls and the text around it say the same in words. MapLibre loads
 * in the browser only, and the worker file is copied by `scripts/copy-map-worker.mjs`.
 */
export function EventMap({
  latitude,
  longitude,
  label,
  language,
}: {
  language: Language;
  latitude: number;
  longitude: number;
  /** The accessible name of the map region ("Map of Arada Jazz House"). */
  label: string;
}) {
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    let map: MapLibreMap | undefined;
    let observer: ResizeObserver | undefined;
    import("maplibre-gl").then(({ Map, Marker, NavigationControl, setWorkerUrl }) => {
      if (cancelled || !container.current) return;
      setWorkerUrl("/maplibre/maplibre-gl-worker.mjs");
      map = new Map({
        container: container.current,
        style: MAP_STYLE,
        center: [longitude, latitude],
        zoom: 15,
        cooperativeGestures: true,
        locale: mapLocale(translator(language)),
        attributionControl: { compact: true },
      });
      map.addControl(new NavigationControl({ showCompass: false }), "top-right");
      const pin = document.createElement("span");
      pin.setAttribute("aria-hidden", "true");
      pin.className =
        "block size-5 rounded-full border-2 border-on-primary bg-primary shadow-raised";
      new Marker({ element: pin }).setLngLat([longitude, latitude]).addTo(map);
      observer = new ResizeObserver(() => map?.resize());
      observer.observe(container.current);
    });
    return () => {
      cancelled = true;
      observer?.disconnect();
      map?.remove();
    };
  }, [latitude, longitude, language]);

  return (
    <div
      role="region"
      aria-label={label}
      className="bv-map h-56 w-full overflow-hidden rounded-xl bg-surface sm:h-64"
    >
      <div ref={container} className="size-full" />
    </div>
  );
}
