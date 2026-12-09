// Server-only: reads a business's widget settings for the framing headers and the widget page.
import {
  cleanOrigins,
  embedColorMode,
  embedLanguage,
  type EmbedColorMode,
  type EmbedLanguage,
} from "@/lib/embed";

export interface EmbedSettings {
  allowedOrigins: string[];
  language: EmbedLanguage | null;
  colorMode: EmbedColorMode;
}

/** What the widget page shows when the settings cannot be read: nothing may frame it. */
export const DENY_ALL: EmbedSettings = { allowedOrigins: [], language: null, colorMode: "AUTO" };

const API_URL =
  process.env.BEAVENT_API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8080";

const cache = new Map<string, { at: number; settings: EmbedSettings }>();
/** A removed origin stops working within this time (the API itself never caches the answer). */
const CACHE_MS = 10_000;

/**
 * The embed settings of a business, read from the API (public endpoint). Any failure is `DENY_ALL`, never an open
 * default; a short cache keeps one viewer's page, its scripts and its actions from asking again and again.
 */
export async function loadEmbedSettings(business: string): Promise<EmbedSettings> {
  const hit = cache.get(business);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.settings;
  try {
    const response = await fetch(`${API_URL}/v1/public/embed/${encodeURIComponent(business)}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) return DENY_ALL;
    const body = (await response.json()) as {
      allowedOrigins?: string[];
      language?: string | null;
      colorMode?: string;
    };
    const settings: EmbedSettings = {
      allowedOrigins: cleanOrigins(Array.isArray(body.allowedOrigins) ? body.allowedOrigins : []),
      language: embedLanguage(body.language),
      colorMode: embedColorMode(body.colorMode) ?? "AUTO",
    };
    if (cache.size > 500) cache.clear();
    cache.set(business, { at: Date.now(), settings });
    return settings;
  } catch {
    return DENY_ALL;
  }
}
