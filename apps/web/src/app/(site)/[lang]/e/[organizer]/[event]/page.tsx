import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { localDateOf, pick } from "@beavent/venue";
import { dualClock, eventStartText, patternText, price } from "@beavent/venue";
import { zoned } from "@beavent/calendar";
import { SiteHeader } from "@/components/SiteHeader";
import { eventText, loadEvent, loadTickets } from "@/lib/events";
import { routeLanguage, translator } from "@/lib/i18n";

type Props = PageProps<"/[lang]/e/[organizer]/[event]">;

const hhmm = (instant: string, zone: string) => {
  const z = zoned(instant, zone);
  return `${String(z.hour).padStart(2, "0")}:${String(z.minute).padStart(2, "0")}`;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang, organizer, event } = await params;
  const language = routeLanguage(lang);
  const e = await loadEvent(organizer, event).catch(() => null);
  if (!e) return { robots: { index: false } };
  const text = eventText(e.translations, language, e.sourceLanguage);
  return {
    title: `${text?.title ?? ""} · ${e.organizer.name}`,
    description: text?.summary,
    openGraph: { title: text?.title, images: e.coverUrl ? [e.coverUrl] : undefined },
    alternates: {
      languages: { am: `/am/e/${organizer}/${event}`, en: `/en/e/${organizer}/${event}` },
    },
  };
}

/** The public page of an event: when, where, what it is, and what a buyer is promised. Reached from search or a link. */
export default async function EventPage({ params, searchParams }: Props) {
  await connection();
  const { lang, organizer, event } = await params;
  const { date: rawDate } = await searchParams;
  const language = routeLanguage(lang);
  const t = translator(language);
  const e = await loadEvent(organizer, event);
  if (!e) notFound();
  // Tickets are on sale for a date: the one chosen in the list of dates, else the next.
  const chosen =
    typeof rawDate === "string" ? e.occurrences.find((o) => o.id === rawDate) : undefined;
  const tickets =
    e.status === "PUBLISHED" || e.status === "SALES_PAUSED" || e.status === "POSTPONED"
      ? await loadTickets(organizer, event, chosen?.id).catch(() => null)
      : null;
  const text = eventText(e.translations, language, e.sourceLanguage);
  const zone = e.schedule?.timezone ?? "Africa/Addis_Ababa";
  const schedule = e.schedule;
  const sameDay = schedule
    ? localDateOf(schedule.startsAt, zone) === localDateOf(schedule.endsAt, zone)
    : true;
  const endsText = schedule
    ? sameDay
      ? (() => {
          const c = dualClock(hhmm(schedule.endsAt, zone), language);
          return `${c.primary} (${c.secondary})`;
        })()
      : eventStartText(schedule.endsAt, zone, language)
    : "";
  const doors = schedule?.doorsOpenAt
    ? (() => {
        const c = dualClock(hhmm(schedule.doorsOpenAt, zone), language);
        return `${c.primary} (${c.secondary})`;
      })()
    : null;
  const paragraphs = (text?.description ?? "").split(/\n{2,}/).filter(Boolean);
  const place = e.place;
  const area = place ? pick(place.area, language) : "";
  const map =
    place?.latitude !== undefined && place?.longitude !== undefined
      ? `https://www.openstreetmap.org/?mlat=${place.latitude}&mlon=${place.longitude}#map=17/${place.latitude}/${place.longitude}`
      : null;
  const faqs = e.content.faqs ?? [];
  const agenda = e.content.agenda ?? [];
  const lineup = e.content.lineup ?? [];
  const highlights = e.content.highlights ?? [];
  const links = e.content.links ?? [];
  const refund =
    e.settings.refundPolicy === "CUSTOM"
      ? e.settings.refundPolicyText
      : t(`event.refund.${e.settings.refundPolicy}`);
  const notice =
    e.status === "PUBLISHED"
      ? null
      : t(`event.status.${e.status as "POSTPONED" | "CANCELLED" | "COMPLETED" | "SALES_PAUSED"}`);

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Event",
    name: text?.title,
    description: text?.summary,
    startDate: schedule?.startsAt,
    endDate: schedule?.endsAt,
    eventStatus:
      e.status === "CANCELLED"
        ? "https://schema.org/EventCancelled"
        : e.status === "POSTPONED"
          ? "https://schema.org/EventPostponed"
          : "https://schema.org/EventScheduled",
    eventAttendanceMode:
      e.format === "ONLINE"
        ? "https://schema.org/OnlineEventAttendanceMode"
        : e.format === "HYBRID"
          ? "https://schema.org/MixedEventAttendanceMode"
          : "https://schema.org/OfflineEventAttendanceMode",
    image: e.coverUrl ? [e.coverUrl] : undefined,
    location: place
      ? {
          "@type": "Place",
          name: place.name,
          address: [place.addressLine, place.city].filter(Boolean).join(", ") || place.name,
        }
      : undefined,
    organizer: { "@type": "Organization", name: e.organizer.name },
    offers: tickets?.items.map((x) => ({
      "@type": "Offer",
      name: eventText(x.name, language, e.sourceLanguage),
      price: (x.priceMinor / 100).toFixed(2),
      priceCurrency: x.currency,
      availability:
        x.state === "ON_SALE"
          ? "https://schema.org/InStock"
          : x.state === "SOLD_OUT"
            ? "https://schema.org/SoldOut"
            : "https://schema.org/PreOrder",
    })),
  };

  const row = (label: string, children: React.ReactNode) => (
    <div className="flex flex-col gap-1 border-b border-border py-4 sm:flex-row sm:gap-6">
      <dt className="bv-type-label w-24 shrink-0 text-fg-muted">{label}</dt>
      <dd className="bv-type-body flex min-w-0 flex-1 flex-col gap-1 text-fg">{children}</dd>
    </div>
  );

  return (
    <div className="flex min-h-full flex-1 flex-col">
      <SiteHeader language={language} path={`/e/${organizer}/${event}`} />
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-8 px-4 pb-12 sm:px-6">
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }}
        />
        {e.coverUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- public CDN image already resized by the files pipeline
          <img
            src={e.coverVariants.w960 ?? e.coverUrl}
            alt=""
            className="aspect-video w-full rounded-lg bg-surface object-cover"
          />
        ) : null}
        <header className="flex flex-col gap-2">
          <h1 className="bv-type-display text-fg">{text?.title}</h1>
          <p className="bv-type-label text-fg-muted">
            <Link href={`/${language}/b/${e.organizer.slug}`} className="hover:text-primary">
              {t("event.by", { name: e.organizer.name })}
            </Link>
            {" · "}
            {pick(e.category, language)}
          </p>
          {text?.summary ? (
            <p className="bv-type-body max-w-prose text-fg-muted">{text.summary}</p>
          ) : null}
        </header>

        {notice ? (
          <p role="status" className="bv-type-body border-s-4 border-accent ps-4 text-fg">
            {notice}
          </p>
        ) : null}

        <dl className="border-t border-border">
          {schedule
            ? row(
                t("event.when"),
                <>
                  {e.pattern ? (
                    <span className="font-semibold">{patternText(e.pattern, language, t)}</span>
                  ) : null}
                  <span className={e.pattern ? "" : "font-semibold"}>
                    {e.pattern
                      ? t("event.next", { time: eventStartText(schedule.startsAt, zone, language) })
                      : eventStartText(schedule.startsAt, zone, language)}
                  </span>
                  {e.pattern ? null : (
                    <span className="bv-type-label text-fg-muted">
                      {t("event.ends", { time: endsText })}
                    </span>
                  )}
                  {doors ? (
                    <span className="bv-type-label text-fg-muted">
                      {t("event.doors", { time: doors })}
                    </span>
                  ) : null}
                </>,
              )
            : null}
          {place || e.onlineProvider
            ? row(
                t("event.where"),
                <>
                  {place ? (
                    <>
                      <span className="font-semibold">{place.name}</span>
                      {place.landmark ? (
                        <span className="bv-type-label text-fg-muted">{place.landmark}</span>
                      ) : null}
                      <span className="bv-type-label text-fg-muted">
                        {[place.addressLine, area || place.city].filter(Boolean).join(" · ")}
                      </span>
                      {map ? (
                        <a
                          href={map}
                          target="_blank"
                          rel="noreferrer"
                          className="bv-type-label inline-flex min-h-12 items-center self-start text-primary hover:text-primary-pressed"
                        >
                          {t("event.map")}
                        </a>
                      ) : null}
                    </>
                  ) : null}
                  {e.onlineProvider ? (
                    <span className="bv-type-label text-fg-muted">
                      {t("event.onlineVia", {
                        provider: t(`portal.events.provider.${e.onlineProvider as "ZOOM"}`),
                      })}
                    </span>
                  ) : null}
                </>,
              )
            : null}
        </dl>

        {tickets && tickets.items.length > 0 ? (
          <section id="tickets" className="flex scroll-mt-4 flex-col gap-3">
            <h2 className="bv-type-title2 text-fg">{t("event.tickets")}</h2>
            {e.occurrenceCount > 1 ? (
              <p className="bv-type-label text-fg-muted">
                {t("event.tickets.for", {
                  date: eventStartText(tickets.startsAt, zone, language),
                })}
              </p>
            ) : null}
            <ul className="divide-y divide-border border-y border-border">
              {tickets.items.map((x) => {
                const name = eventText(x.name, language, e.sourceLanguage) ?? "";
                const description = eventText(x.description, language, e.sourceLanguage);
                const phase = x.phaseName
                  ? eventText(x.phaseName, language, e.sourceLanguage)
                  : null;
                const cost =
                  x.pricing === "FREE"
                    ? t("event.ticket.free")
                    : x.pricing === "PAID"
                      ? price(x.priceMinor, x.currency, language)
                      : t(
                          x.pricing === "DONATION" ? "event.ticket.donation" : "event.ticket.pwyw",
                          {
                            price: price(x.minPriceMinor ?? 0, x.currency, language),
                          },
                        );
                const status =
                  x.state === "SOLD_OUT"
                    ? t("event.ticket.soldOut")
                    : x.state === "ENDED"
                      ? t("event.ticket.ended")
                      : x.state === "PAUSED"
                        ? t("event.ticket.paused")
                        : x.state === "NOT_YET"
                          ? x.salesStartAt
                            ? t("event.ticket.notYet", {
                                time: eventStartText(x.salesStartAt, zone, language),
                              })
                            : t("event.ticket.notYetPlain")
                          : x.left !== undefined && x.left <= 10
                            ? t("event.ticket.left", { count: x.left })
                            : null;
                const dim = x.state !== "ON_SALE";
                return (
                  <li key={x.id} className="flex flex-col gap-1 py-4">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span
                        className={`bv-type-body font-semibold ${dim ? "text-fg-muted" : "text-fg"}`}
                      >
                        {name}
                      </span>
                      <span
                        className={`bv-type-body font-semibold ${dim ? "text-fg-muted" : "text-fg"}`}
                      >
                        {cost}
                      </span>
                    </div>
                    {phase ? <span className="bv-type-label text-fg-muted">{phase}</span> : null}
                    {description ? (
                      <span className="bv-type-label max-w-prose text-fg-muted">{description}</span>
                    ) : null}
                    <span className="bv-type-caption text-fg-muted">
                      {[
                        status,
                        x.admissionsPerUnit > 1
                          ? t("event.ticket.admits", { count: x.admissionsPerUnit })
                          : null,
                        x.state === "ON_SALE" && x.maxPerOrder > 1
                          ? t("event.ticket.upTo", { count: x.maxPerOrder })
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </li>
                );
              })}
            </ul>
            <p className="bv-type-body text-fg-muted">{t("event.tickets.buying")}</p>
            {e.occurrenceCount > 1 ? (
              <p className="bv-type-caption text-fg-muted">{t("event.tickets.pickDate")}</p>
            ) : null}
          </section>
        ) : null}

        {e.pattern && e.occurrences.length > 0 ? (
          <section className="flex flex-col gap-3">
            <h2 className="bv-type-title2 text-fg">{t("event.dates")}</h2>
            <ul className="divide-y divide-border border-y border-border">
              {e.occurrences.slice(0, 12).map((o) => (
                <li key={o.id}>
                  <Link
                    href={`/${language}/e/${organizer}/${event}?date=${o.id}#tickets`}
                    aria-current={tickets?.occurrenceId === o.id ? "true" : undefined}
                    className="bv-type-body flex min-h-12 items-center py-3 text-fg hover:text-primary aria-[current=true]:font-semibold focus-visible:outline-2 focus-visible:outline-focus"
                  >
                    {eventStartText(o.startsAt, zone, language)}
                    {o.slotLabel ? ` · ${o.slotLabel}` : ""}
                  </Link>
                </li>
              ))}
            </ul>
            {e.occurrenceCount > Math.min(12, e.occurrences.length) ? (
              <p className="bv-type-caption text-fg-muted">
                {t("event.dates.more", {
                  count: e.occurrenceCount - Math.min(12, e.occurrences.length),
                })}
              </p>
            ) : null}
          </section>
        ) : null}

        {paragraphs.length > 0 || highlights.length > 0 ? (
          <section className="flex flex-col gap-3">
            <h2 className="bv-type-title2 text-fg">{t("event.about")}</h2>
            {paragraphs.map((p, i) => (
              <p key={i} className="bv-type-body max-w-prose whitespace-pre-line text-fg">
                {p}
              </p>
            ))}
            {highlights.length > 0 ? (
              <ul className="flex max-w-prose list-disc flex-col gap-1 ps-5">
                {highlights.map((h, i) => (
                  <li key={i} className="bv-type-body text-fg">
                    {pick(h, language)}
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
        ) : null}

        {agenda.length > 0 ? (
          <section className="flex flex-col gap-3">
            <h2 className="bv-type-title2 text-fg">{t("event.agenda")}</h2>
            <ul className="divide-y divide-border border-y border-border">
              {agenda.map((a, i) => {
                const c = a.time ? dualClock(a.time, language) : null;
                return (
                  <li key={i} className="flex gap-4 py-3">
                    <span className="bv-type-label w-32 shrink-0 text-fg-muted">
                      {c ? `${c.primary} (${c.secondary})` : ""}
                    </span>
                    <span className="bv-type-body text-fg">{pick(a.title, language)}</span>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}

        {lineup.length > 0 ? (
          <section className="flex flex-col gap-3">
            <h2 className="bv-type-title2 text-fg">{t("event.lineup")}</h2>
            <ul className="divide-y divide-border border-y border-border">
              {lineup.map((p, i) => (
                <li key={i} className="flex flex-col py-3">
                  <span className="bv-type-body font-semibold text-fg">{p.name}</span>
                  {p.role ? (
                    <span className="bv-type-label text-fg-muted">{pick(p.role, language)}</span>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {faqs.length > 0 ? (
          <section className="flex flex-col gap-3">
            <h2 className="bv-type-title2 text-fg">{t("event.faqs")}</h2>
            <div className="divide-y divide-border border-y border-border">
              {faqs.map((f, i) => (
                <details key={i} className="group py-1">
                  <summary className="bv-type-body flex min-h-12 cursor-pointer items-center font-semibold text-fg focus-visible:outline-2 focus-visible:outline-focus">
                    {pick(f.question, language)}
                  </summary>
                  <p className="bv-type-body max-w-prose pb-3 text-fg-muted">
                    {pick(f.answer, language)}
                  </p>
                </details>
              ))}
            </div>
          </section>
        ) : null}

        <section className="flex flex-col gap-2">
          <h2 className="bv-type-title2 text-fg">{t("event.good")}</h2>
          <ul className="flex max-w-prose flex-col gap-1">
            {e.settings.minAge ? (
              <li className="bv-type-body text-fg">
                {t("event.minAge", { age: e.settings.minAge })}
              </li>
            ) : null}
            <li className="bv-type-body text-fg">{refund}</li>
            <li className="bv-type-body text-fg">
              {t("event.maxPerOrder", { count: e.settings.maxTicketsPerOrder })}
            </li>
          </ul>
        </section>

        {links.length > 0 ? (
          <section className="flex flex-col gap-2">
            <h2 className="bv-type-title2 text-fg">{t("event.links")}</h2>
            <ul className="flex flex-col">
              {links.map((l, i) => (
                <li key={i}>
                  <a
                    href={l.url}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="bv-type-body inline-flex min-h-12 items-center text-primary hover:text-primary-pressed"
                  >
                    {l.label}
                  </a>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </main>
    </div>
  );
}
