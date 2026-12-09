import type { Metadata } from "next";
import { headers } from "next/headers";
import { connection } from "next/server";
import { createTranslator } from "@beavent/i18n";
import { embedLanguage } from "@/lib/embed";
import { loadEmbedSettings } from "@/lib/embed-settings";
import { loadVenue } from "@/lib/venue";
import { EmbedBooking } from "./EmbedBooking";
import { EmbedNotice } from "./EmbedNotice";

export const metadata: Metadata = { title: "Beavent", robots: { index: false, follow: false } };

/**
 * The embeddable booking widget (plan 8.6): a chrome-less booking flow for one place, for the iframe on a partner's
 * website and for opening on its own. The framing headers come from `proxy.ts`; the language and colour mode from the
 * snippet's query or the business's settings.
 */
export default async function EmbedBookPage({
  params,
}: PageProps<"/embed/book/[business]/[location]">) {
  await connection();
  const { business, location } = await params;
  const language = embedLanguage((await headers()).get("x-embed-language")) ?? "am";
  const t = createTranslator(language);
  const siteName = t("app.name");
  const [settings, venue] = await Promise.all([
    loadEmbedSettings(business),
    loadVenue(business, location).catch(() => "failed" as const),
  ]);
  if (venue === "failed") {
    return (
      <EmbedNotice
        title={t("embed.error.title")}
        body={t("embed.error.body")}
        retry={t("embed.retry")}
      />
    );
  }
  if (!venue || !venue.onlineBooking) {
    return (
      <EmbedNotice
        title={t("embed.unavailable.title")}
        body={t("embed.unavailable.body", { name: siteName })}
        href={venue ? `/${language}/b/${business}/${location}` : undefined}
        hrefLabel={t("embed.openOnBeavent", { name: siteName })}
      />
    );
  }
  return (
    <EmbedBooking
      venue={venue}
      language={language}
      allowedOrigins={settings.allowedOrigins}
      siteName={siteName}
    />
  );
}
