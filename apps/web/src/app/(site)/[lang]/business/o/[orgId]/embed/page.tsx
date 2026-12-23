import { headers } from "next/headers";
import { routeLanguage, translator } from "@/lib/i18n";
import { portalApi, unwrap } from "@/lib/business/session";
import { embedColorMode, embedLanguage } from "@/lib/embed";
import { EmbedForm } from "./EmbedForm";

/** The origin this site is served from (the snippet points at it); `null` when the host header is not a plain one. */
async function siteOrigin(): Promise<string | null> {
  const incoming = await headers();
  const host = incoming.get("x-forwarded-host") ?? incoming.get("host");
  const proto = incoming.get("x-forwarded-proto") ?? "https";
  if (!host || !/^[a-z0-9.-]+(?::[0-9]{1,5})?$/i.test(host)) return null;
  return `${host.startsWith("localhost") ? "http" : proto === "http" ? "http" : "https"}://${host}`;
}

/** P-08 "Booking on your website": who may show the booking form, how it looks, and the code to paste. */
export default async function EmbedPage({ params }: PageProps<"/[lang]/business/o/[orgId]/embed">) {
  const { lang, orgId } = await params;
  const language = routeLanguage(lang);
  const t = translator(language);
  const api = await portalApi(language);
  const org = unwrap(await api.GET("/v1/orgs/{orgId}", { params: { path: { orgId } } }));
  const settings = unwrap(
    await api.GET("/v1/orgs/{orgId}/embed-settings", { params: { path: { orgId } } }),
  );
  const locations = unwrap(
    await api.GET("/v1/orgs/{orgId}/locations", { params: { path: { orgId } } }),
  );
  const places = locations.items
    .filter((l) => l.status === "ACTIVE" && l.onlineBooking)
    .map((l) => ({ slug: l.slug, name: l.name }));
  // Events a buyer can use the widget for: the published ones (a draft or a past event sells nothing).
  const events = (
    await api.GET("/v1/orgs/{orgId}/events", {
      params: { path: { orgId }, query: { tab: "UPCOMING" } },
    })
  ).data;
  const sellable = (events?.items ?? [])
    .filter((e) => e.status === "PUBLISHED")
    .map((e) => ({ slug: e.slug, name: e.title }));
  const keys = [
    "origins",
    "originsHint",
    "originsNone",
    "language",
    "langAm",
    "langEn",
    "mode",
    "modeAuto",
    "modeLight",
    "modeDark",
    "modeHint",
    "save",
    "saved",
    "snippet",
    "snippetHint",
    "place",
    "copy",
    "copied",
    "preview",
    "noPlace",
    "tickets.title",
    "tickets.hint",
    "tickets.event",
    "tickets.none",
  ] as const;
  return (
    <>
      <h1 className="bv-type-display text-balance">{t("portal.embed.title")}</h1>
      <p className="bv-type-body max-w-prose text-fg-muted">{t("portal.embed.intro")}</p>
      <EmbedForm
        language={language}
        orgId={orgId}
        business={org.slug}
        siteOrigin={await siteOrigin()}
        places={places}
        events={sellable}
        ticketsFrameTitle={t("portal.embed.tickets.frameTitle", { event: "{event}" })}
        initial={{
          origins: settings.allowedOrigins,
          language: embedLanguage(settings.language) ?? "am",
          colorMode: embedColorMode(settings.colorMode) ?? "AUTO",
        }}
        frameTitle={t("booking.title", { name: org.displayName })}
        labels={Object.fromEntries(
          keys.map((k) => [k, t(`portal.embed.${k}` as "portal.embed.save")]),
        )}
      />
    </>
  );
}
