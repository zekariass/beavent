import type { Schemas } from "@beavent/api-client";
import type { Language } from "@beavent/i18n";
import { stamp } from "@/lib/ops/format";

export type AdminVenue = Schemas["AdminVenue"];
export type VenueUsage = Schemas["AdminVenueUsage"];

/** A text of the venue in the reader's language, else English, else Amharic. */
export function venueText(texts: Record<string, string>, language: Language): string | undefined {
  return texts[language] ?? texts.en ?? texts.am;
}

export function venueName(v: AdminVenue, language: Language): string {
  return venueText(v.name, language) ?? "—";
}

/** Landmark first, then the address line (landmark-first addresses, doc 06). */
export function venueWhere(v: AdminVenue, language: Language): string {
  return [venueText(v.landmark, language), v.addressLine].filter(Boolean).join(" · ") || "—";
}

export function venueArea(v: AdminVenue): string {
  return [v.areaName, v.city].filter(Boolean).join(" · ") || "—";
}

/** One date at the venue in its own time zone: the reader's calendar, the other muted, the 24-hour clock. */
export function dateText(value: string, timeZone: string, language: Language) {
  const s = stamp(value, language, timeZone);
  return { line: `${s.date} · ${s.time}`, other: s.other };
}
