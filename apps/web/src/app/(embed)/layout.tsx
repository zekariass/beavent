import type { Metadata } from "next";
import { headers } from "next/headers";
import { scriptOf } from "@beavent/i18n";
import { embedColorMode, embedLanguage } from "@/lib/embed";
import { fontVariables } from "@/lib/fonts";
import "@/app/globals.css";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/**
 * Root layout of the embeddable widget: no site header, no footer, no language prefix. The language and the colour
 * mode come from `proxy.ts` (the snippet's query, else the business's settings); AUTO follows the visitor's device.
 */
export default async function EmbedLayout({ children }: { children: React.ReactNode }) {
  const incoming = await headers();
  const language = embedLanguage(incoming.get("x-embed-language")) ?? "am";
  const mode = embedColorMode(incoming.get("x-embed-mode")) ?? "AUTO";
  return (
    <html
      lang={language}
      data-script={scriptOf(language)}
      data-theme={mode === "AUTO" ? undefined : mode.toLowerCase()}
      className={`${fontVariables} antialiased`}
    >
      <body>{children}</body>
    </html>
  );
}
