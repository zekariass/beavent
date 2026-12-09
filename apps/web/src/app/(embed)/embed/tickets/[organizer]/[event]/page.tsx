import type { Metadata } from "next";
import { headers } from "next/headers";
import { connection } from "next/server";
import { createTranslator } from "@beavent/i18n";
import { eventStartText } from "@beavent/venue";
import { EmbedNotice } from "@/app/(embed)/embed/book/[business]/[location]/EmbedNotice";
import { embedColorMode, embedLanguage } from "@/lib/embed";
import { loadEmbedSettings } from "@/lib/embed-settings";
import {
  eventText,
  loadAllInPrices,
  loadEvent,
  loadExtras,
  loadQuestions,
  loadTickets,
} from "@/lib/events";
import { EmbedTickets } from "./EmbedTickets";

export const metadata: Metadata = { title: "Beavent", robots: { index: false, follow: false } };

/** The only values from the address that the page repeats in its own links: a date id and a code, both bounded. */
const ID = /^[0-9a-f-]{36}$/;

/**
 * The embeddable ticket widget (plan 8.6): the event's ticket selector and guest checkout for a partner's own website,
 * with no site chrome and no cookie. The framing headers come from `proxy.ts` and are those of the organizer in the
 * address; the event is read under that same organizer, so an event of anyone else is "not found" here and the page
 * cannot be used to sell it from a site the other organizer never listed.
 */
export default async function EmbedTicketsPage({
  params,
  searchParams,
}: PageProps<"/embed/tickets/[organizer]/[event]">) {
  await connection();
  const { organizer, event } = await params;
  const { date: rawDate, code: rawCode, lang: rawLang, mode: rawMode } = await searchParams;
  const language = embedLanguage((await headers()).get("x-embed-language")) ?? "am";
  const t = createTranslator(language);
  const siteName = t("app.name");
  const code = typeof rawCode === "string" ? rawCode.trim().slice(0, 40) : "";
  const dateId = typeof rawDate === "string" && ID.test(rawDate) ? rawDate : undefined;

  // A date's link keeps the look the snippet asked for (and the access code), nothing else from the address.
  const dateHref = (id: string) => {
    const query = new URLSearchParams();
    const lang = typeof rawLang === "string" ? embedLanguage(rawLang) : null;
    const mode = typeof rawMode === "string" ? embedColorMode(rawMode) : null;
    if (lang) query.set("lang", lang);
    if (mode && mode !== "AUTO") query.set("mode", mode.toLowerCase());
    if (code) query.set("code", code);
    query.set("date", id);
    return `?${query}`;
  };

  const failed = (
    <EmbedNotice
      title={t("embed.tickets.error.title")}
      body={t("embed.error.body")}
      retry={t("embed.retry")}
    />
  );
  const [settings, e] = await Promise.all([
    loadEmbedSettings(organizer),
    loadEvent(organizer, event).catch(() => "failed" as const),
  ]);
  if (e === "failed") return failed;
  // Not found, not public, or (defence in depth) not this organizer's: nothing is sold here.
  if (!e || e.organizer.slug.toLowerCase() !== organizer.toLowerCase()) {
    return (
      <EmbedNotice
        title={t("embed.tickets.unavailable.title")}
        body={t("embed.tickets.unavailable.body", { name: siteName })}
      />
    );
  }
  const link = `/${language}/e/${e.organizer.slug}/${e.slug}`;
  const text = eventText(e.translations, language, e.sourceLanguage);
  const title = text?.title ?? "";
  const open = (
    <EmbedNotice
      title={title}
      body={
        e.status === "CANCELLED" || e.status === "COMPLETED"
          ? t(`event.status.${e.status}`)
          : t("embed.tickets.unavailable.body", { name: siteName })
      }
      href={link}
      hrefLabel={t("embed.openOnBeavent", { name: siteName })}
    />
  );
  if (e.status === "CANCELLED" || e.status === "COMPLETED" || e.status === "DRAFT") return open;

  const chosen = dateId ? e.occurrences.find((o) => o.id === dateId) : undefined;
  const tickets =
    e.status === "PUBLISHED" || e.status === "SALES_PAUSED" || e.status === "POSTPONED"
      ? await loadTickets(organizer, event, chosen?.id, code || undefined).catch(
          () => "failed" as const,
        )
      : null;
  if (tickets === "failed") return failed;
  if (!tickets) return open;
  const [allIn, questions, extras] = await Promise.all([
    loadAllInPrices(organizer, event, tickets, code || undefined),
    loadQuestions(organizer, event),
    loadExtras(organizer, event, tickets.occurrenceId),
  ]);

  const zone = e.schedule?.timezone ?? "Africa/Addis_Ababa";
  const place = e.place;
  const refund =
    e.settings.refundPolicy === "CUSTOM"
      ? e.settings.refundPolicyText
      : t(`event.refund.${e.settings.refundPolicy}`);
  const notice =
    e.status === "PUBLISHED"
      ? null
      : t(`event.status.${e.status as "POSTPONED" | "CANCELLED" | "COMPLETED" | "SALES_PAUSED"}`);

  return (
    <EmbedTickets
      language={language}
      allowedOrigins={settings.allowedOrigins}
      siteName={siteName}
      eventHref={link}
      head={{
        title,
        organizerName: e.organizer.name,
        when: e.schedule ? eventStartText(e.schedule.startsAt, zone, language) : null,
        where: place ? [place.name, place.landmark].filter(Boolean).join(" · ") : null,
        notice,
      }}
      dates={
        e.pattern
          ? e.occurrences.slice(0, 12).map((o) => ({
              id: o.id,
              href: dateHref(o.id),
              text: `${eventStartText(o.startsAt, zone, language)}${o.slotLabel ? ` · ${o.slotLabel}` : ""}`,
              current: o.id === tickets.occurrenceId,
            }))
          : []
      }
      picker={{
        language,
        organizer,
        organizerName: e.organizer.name,
        event,
        sourceLanguage: e.sourceLanguage,
        zone,
        occurrenceId: tickets.occurrenceId,
        startsAt: tickets.startsAt,
        showDate: e.occurrenceCount > 1,
        items: tickets.items,
        allIn,
        questions,
        extras,
        initialCode: code,
        initialAccess: tickets.accessCodeStatus === "APPLIED",
        salesPaused: tickets.salesPaused,
        open: e.status === "PUBLISHED",
        maxPerOrder: e.settings.maxTicketsPerOrder,
        refundText: refund ?? "",
        signedInAs: null,
        guestOrderCount: 0,
      }}
    />
  );
}
