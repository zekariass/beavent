import { Fraunces_600SemiBold } from "@expo-google-fonts/fraunces/600SemiBold";
import { InstrumentSans_400Regular } from "@expo-google-fonts/instrument-sans/400Regular";
import { InstrumentSans_500Medium } from "@expo-google-fonts/instrument-sans/500Medium";
import { InstrumentSans_600SemiBold } from "@expo-google-fonts/instrument-sans/600SemiBold";
import { NotoSansEthiopic_400Regular } from "@expo-google-fonts/noto-sans-ethiopic/400Regular";
import { NotoSansEthiopic_500Medium } from "@expo-google-fonts/noto-sans-ethiopic/500Medium";
import { NotoSansEthiopic_600SemiBold } from "@expo-google-fonts/noto-sans-ethiopic/600SemiBold";
import type { FontFamilyRole } from "@beavent/ui";

/**
 * Noto Sans Ethiopic, bundled on every platform (decision Q4: consistent Ge'ez glyphs; iOS would otherwise fall back
 * to Kefa). Only the three weights of the type scale are imported — the package's main entry would bundle all nine.
 */
export const ETHIOPIC_FONT_FILES = {
  NotoSansEthiopic_400Regular,
  NotoSansEthiopic_500Medium,
  NotoSansEthiopic_600SemiBold,
};

/**
 * Jacaranda Latin faces (Figma Foundations): Instrument Sans 400/500/600 for the interface and Fraunces SemiBold for
 * `display` and `headline` roles (the only Fraunces weight the apps use; the web hero's Regular is web only). Imported
 * by subpath for the same reason as above.
 */
export const LATIN_FONT_FILES = {
  InstrumentSans_400Regular,
  InstrumentSans_500Medium,
  InstrumentSans_600SemiBold,
  Fraunces_600SemiBold,
};

/** Every font file the apps load before the first render. */
export const FONT_FILES = { ...ETHIOPIC_FONT_FILES, ...LATIN_FONT_FILES };

type Weight = "400" | "500" | "600";

/** Font family per weight (React Native needs one family name per weight for custom fonts). */
export const ETHIOPIC_FAMILY: Record<Weight, keyof typeof ETHIOPIC_FONT_FILES> = {
  "400": "NotoSansEthiopic_400Regular",
  "500": "NotoSansEthiopic_500Medium",
  "600": "NotoSansEthiopic_600SemiBold",
};

const SANS_FAMILY: Record<Weight, keyof typeof LATIN_FONT_FILES> = {
  "400": "InstrumentSans_400Regular",
  "500": "InstrumentSans_500Medium",
  "600": "InstrumentSans_600SemiBold",
};

/** Family name of a Latin role: Fraunces SemiBold for display roles, Instrument Sans otherwise. */
export const latinFamily = (font: FontFamilyRole, weight: Weight): keyof typeof LATIN_FONT_FILES =>
  font === "display" ? "Fraunces_600SemiBold" : SANS_FAMILY[weight];
