import { Fraunces, Instrument_Sans, Noto_Sans_Ethiopic } from "next/font/google";

// Jacaranda type (docs/design/beavent/DESIGN_TOKENS.md §3): Instrument Sans for the interface, Fraunces for display and
// headline roles, Noto Sans Ethiopic for Ge'ez. The three variables are what `tokens.css` and `globals.css` read.
const latin = Instrument_Sans({
  variable: "--font-latin",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
});
const display = Fraunces({
  variable: "--font-display",
  subsets: ["latin"],
  weight: ["400", "600"],
});
const ethiopic = Noto_Sans_Ethiopic({ variable: "--font-ethiopic", subsets: ["ethiopic"] });

/** Class names for `<html>` that define the three font CSS variables. */
export const fontVariables = `${latin.variable} ${display.variable} ${ethiopic.variable}`;
