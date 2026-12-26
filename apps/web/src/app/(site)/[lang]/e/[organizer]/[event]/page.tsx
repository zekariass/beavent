import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { localDateOf, pick } from "@beavent/venue";
import { dualClock, eventRefundLine, eventStartText, patternText } from "@beavent/venue";
import { zoned } from "@beavent/calendar";
import { Icon, type IconName } from "@/components/Icon";
import { SiteHeader } from "@/components/SiteHeader";
import { EventMap } from "@/components/events/EventMap";
import { ReadMore } from "@/components/events/ReadMore";
import { EventRemindMe } from "@/components/events/EventRemindMe";
import { EventWaitlistJoin } from "@/components/events/EventWaitlistJoin";
import { TicketPicker } from "@/components/events/TicketPicker";
import { TicketsLoadError } from "@/components/events/TicketsLoadError";
import { EventReviewsSection } from "@/components/reviews/EventReviewsSection";
import { RatingInline } from "@/components/reviews/Stars";
import { customerApi } from "@/lib/customer/session";
import {
  eventText,
  loadAllInPrices,
  loadEvent,
  loadExtras,
  loadQuestions,
  loadTickets,
} from "@/lib/events";
import { loadEventReviews } from "@/lib/event-reviews-actions";
import { guestOrderIds } from "@/lib/events/orders";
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
  const { date: rawDate, code: rawCode, waitlist: rawWaitlist } = await searchParams;
  // A link from the organizer can carry an access code (`?code=…`): it shows the tickets the code unlocks.
  const code = typeof rawCode === "string" ? rawCode.trim().slice(0, 40) : "";
  const language = routeLanguage(lang);
  const t = translator(language);
  const e = await loadEvent(organizer, event);
  if (!e) notFound();
  // Tickets are on sale for a date: the one chosen in the list of dates, else the next.
  const chosen =
    typeof rawDate === "string" ? e.occurrences.find((o) => o.id === rawDate) : undefined;
  const loaded =
    e.status === "PUBLISHED" || e.status === "SALES_PAUSED" || e.status === "POSTPONED"
      ? await loadTickets(organizer, event, chosen?.id, code || undefined).catch(
          () => "failed" as const,
        )
      : null;
  // A failed call (rate limit, server error, network) keeps the tickets area with a retry; it never vanishes silently.
  const ticketsFailed = loaded === "failed";
  const tickets = loaded === "failed" ? null : loaded;
  const allIn = tickets ? await loadAllInPrices(organizer, event, tickets, code || undefined) : {};
  const questions = tickets ? await loadQuestions(organizer, event) : [];
  const extras = tickets ? await loadExtras(organizer, event, tickets.occurrenceId) : [];
  const api = await customerApi(language);
  const me = api ? (await api.GET("/v1/me")).data : undefined;
  const signedInAs = me ? me.firstName?.trim() || me.displayName?.trim() || me.phone || null : null;
  // The person's waitlist places and "Remind me" for this event; an open offer (`?waitlist=<entry>`, from the offer
  // message or their account) buys the tickets it holds.
  const myWaitlist =
    api && tickets
      ? ((await api.GET("/v1/me/event-waitlist", { params: { query: { eventId: e.id } } })).data
          ?.items ?? [])
      : [];
  const myReminder =
    api && tickets
      ? ((
          await api.GET("/v1/me/event-reminders", { params: { query: { eventId: e.id } } })
        ).data?.items.find((r) => r.status === "ACTIVE") ?? null)
      : null;
  const offered = myWaitlist.find(
    (w) =>
      w.status === "OFFERED" &&
      w.offer?.status === "OPEN" &&
      w.event.occurrenceId === tickets?.occurrenceId &&
      (typeof rawWaitlist !== "string" || rawWaitlist === w.id),
  );
  const offer =
    offered?.offer && typeof rawWaitlist === "string"
      ? {
          id: offered.offer.id,
          ticketTypeId: offered.ticketTypeId,
          quantity: offered.offer.quantity,
          expiresAt: offered.offer.expiresAt,
        }
      : null;
  const waitable =
    tickets && tickets.waitlist && e.status === "PUBLISHED" && !offer
      ? tickets.items
          .filter((x) => x.state === "SOLD_OUT" && x.validity !== "ALL_OCCURRENCES")
          .map((x) => ({
            id: x.id,
            label: eventText(x.name, language, e.sourceLanguage) ?? "",
            min: Math.max(1, x.minPerOrder),
            max: Math.min(x.maxPerOrder, e.settings.maxTicketsPerOrder),
          }))
      : [];
  const waitlistBlock = !tickets ? null : waitable.length > 0 ? (
    <EventWaitlistJoin
      language={language}
      organizer={organizer}
      event={event}
      occurrenceId={tickets.occurrenceId}
      types={waitable}
      entry={
        myWaitlist.find(
          (w) =>
            (w.status === "WAITING" || w.status === "OFFERED") &&
            w.event.occurrenceId === tickets.occurrenceId,
        ) ?? null
      }
      signedIn={api !== null}
      allSoldOut={tickets.items.every((x) => x.state === "SOLD_OUT")}
    />
  ) : e.status === "PUBLISHED" &&
    tickets.items.length > 0 &&
    tickets.items.every((x) => x.state === "NOT_YET") ? (
    <EventRemindMe
      language={language}
      organizer={organizer}
      event={event}
      reminder={myReminder}
      signedIn={api !== null}
    />
  ) : null;
  const guestOrders = await guestOrderIds();
  const reviews = await loadEventReviews(language, organizer, event);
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
  const description = (text?.description ?? "").trim();
  const place = e.place;
  const area = place ? pick(place.area, language) : "";
  const pin =
    place?.latitude !== undefined && place?.longitude !== undefined
      ? { latitude: place.latitude, longitude: place.longitude }
      : null;
  // Directions open the maps app or Google Maps on the venue's pin (the same address the phone app uses).
  const directions = pin
    ? `https://www.google.com/maps/dir/?api=1&destination=${pin.latitude},${pin.longitude}`
    : null;
  const klass = e.classInfo ?? undefined;
  const classDates = new Map((klass?.dates ?? []).map((d) => [d.occurrenceId, d]));
  const faqs = e.content.faqs ?? [];
  const agenda = e.content.agenda ?? [];
  const lineup = e.content.lineup ?? [];
  const highlights = e.content.highlights ?? [];
  const links = e.content.links ?? [];
  const cohosts = e.content.cohosts ?? [];
  const refund = eventRefundLine(
    e.settings,
    e.postponement,
    e.schedule?.timezone ?? e.pattern?.timezone ?? "Africa/Addis_Ababa",
    language,
    t,
  );
  // A moved date leaves the status at PUBLISHED: the page's `postponement` says so.
  const moved = e.status === "PUBLISHED" && e.postponement !== undefined;
  const notice = moved
    ? t("event.status.POSTPONED")
    : e.status === "PUBLISHED"
      ? null
      : t(`event.status.${e.status as "POSTPONED" | "CANCELLED" | "COMPLETED" | "SALES_PAUSED"}`);

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Event",
    name: text?.title,
    description: text?.summary,
    startDate: schedule?.startsAt,
    endDate: schedule?.endsAt,
    previousStartDate: e.postponement?.from,
    eventStatus:
      e.status === "CANCELLED"
        ? "https://schema.org/EventCancelled"
        : e.status === "POSTPONED" || moved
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

  const row = (label: string, children: React.ReactNode, icon: IconName = "calendar") => (
    <div className="flex gap-3">
      <span className="mt-0.5 text-primary">
        <Icon name={icon} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <dt className="sr-only">{label}</dt>
        <dd className="bv-type-body flex min-w-0 flex-col gap-0.5 text-fg">{children}</dd>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-full flex-1 flex-col">
      <SiteHeader language={language} path={`/e/${organizer}/${event}`} />
      <main className="bv-column max-w-3xl flex flex-1 flex-col gap-8 pt-8 pb-16">
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }}
        />
        {e.coverUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- public CDN image already resized by the files pipeline
          <img
            src={e.coverVariants.w960 ?? e.coverUrl}
            alt={pick(e.coverAltText, language)}
            className="aspect-video w-full rounded-xl bg-surface object-cover"
          />
        ) : null}
        <header className="flex flex-col gap-2">
          <h1 className="bv-display-m">{text?.title}</h1>
          <p className="bv-type-label text-fg-muted">
            <Link href={`/${language}/b/${e.organizer.slug}`} className="hover:text-primary">
              {t("event.by", { name: e.organizer.name })}
            </Link>
            {" · "}
            {pick(e.category, language)}
          </p>
          {e.organizer.pastEvents || e.organizer.rating !== undefined ? (
            <div className="bv-type-label flex flex-wrap items-center gap-x-3 gap-y-1 text-fg-muted">
              {e.organizer.pastEvents ? (
                <span>{t("event.organizer.pastEvents", { count: e.organizer.pastEvents })}</span>
              ) : null}
              {e.organizer.rating !== undefined ? (
                <RatingInline
                  average={e.organizer.rating}
                  count={e.organizer.ratingCount ?? 0}
                  language={language}
                />
              ) : null}
            </div>
          ) : null}
          {cohosts.length > 0 ? (
            <p className="bv-type-label text-fg-muted">
              {t("event.hostedWith")}{" "}
              {cohosts.map((h, i) => (
                <span key={i}>
                  {i > 0 ? ", " : ""}
                  {h.url ? (
                    <a
                      href={h.url}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="text-primary hover:text-primary-pressed"
                    >
                      {h.name}
                    </a>
                  ) : (
                    h.name
                  )}
                </span>
              ))}
            </p>
          ) : null}
          {text?.summary ? (
            <p className="bv-type-body max-w-prose text-fg-muted">{text.summary}</p>
          ) : null}
        </header>

        {notice ? (
          <p role="status" className="bv-type-body border-s-4 border-accent ps-4 text-fg">
            {notice}
          </p>
        ) : null}

        <dl className="grid gap-6 sm:grid-cols-2">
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
                      {directions ? (
                        <a
                          href={directions}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="bv-type-label inline-flex min-h-12 items-center self-start text-primary underline underline-offset-4 hover:text-primary-pressed focus-visible:outline-2 focus-visible:outline-focus"
                        >
                          {t("venue.directions")}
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
                "mapPin",
              )
            : null}
          {klass
            ? row(
                t("events.class.taughtBy"),
                <>
                  <span className="font-semibold">{klass.instructorName}</span>
                  <span className="bv-type-label text-fg-muted">
                    {t("events.class.heldIn")}: {klass.roomName}
                    {klass.capacity
                      ? ` · ${t("events.class.places", { count: klass.capacity })}`
                      : ""}
                  </span>
                </>,
              )
            : null}
        </dl>

        {pin && place ? (
          <EventMap
            language={language}
            latitude={pin.latitude}
            longitude={pin.longitude}
            label={t("event.map.label", { place: place.name })}
          />
        ) : null}

        {ticketsFailed ? <TicketsLoadError language={language} /> : null}

        {tickets && (tickets.items.length > 0 || e.status === "PUBLISHED") ? (
          <TicketPicker
            key={tickets.occurrenceId}
            language={language}
            organizer={organizer}
            organizerName={e.organizer.name}
            event={event}
            sourceLanguage={e.sourceLanguage}
            zone={zone}
            occurrenceId={tickets.occurrenceId}
            startsAt={tickets.startsAt}
            showDate={e.occurrenceCount > 1}
            items={tickets.items}
            allIn={allIn}
            questions={questions}
            extras={extras}
            initialCode={code}
            initialAccess={tickets.accessCodeStatus === "APPLIED"}
            salesPaused={tickets.salesPaused}
            open={e.status === "PUBLISHED"}
            maxPerOrder={e.settings.maxTicketsPerOrder}
            refundText={refund ?? ""}
            signedInAs={signedInAs}
            guestOrderCount={guestOrders.length}
            offer={offer}
            waitlist={waitlistBlock}
          />
        ) : null}

        {e.pattern && e.occurrences.length > 0 ? (
          <section className="flex flex-col gap-3">
            <h2 className="bv-type-title1 text-fg">{t("event.dates")}</h2>
            <ul className="divide-y divide-border border-y border-border">
              {e.occurrences.slice(0, 12).map((o) => {
                const c = classDates.get(o.id);
                const cancelled = c?.status === "CANCELLED";
                return (
                  <li key={o.id}>
                    <Link
                      href={`/${language}/e/${organizer}/${event}?date=${o.id}#tickets`}
                      aria-current={tickets?.occurrenceId === o.id ? "true" : undefined}
                      className="bv-type-body flex min-h-12 flex-col justify-center gap-1 py-3 text-fg hover:text-primary aria-[current=true]:font-semibold focus-visible:outline-2 focus-visible:outline-focus sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                    >
                      <span className={cancelled ? "text-fg-muted line-through" : undefined}>
                        {eventStartText(o.startsAt, zone, language)}
                        {o.slotLabel ? ` · ${o.slotLabel}` : ""}
                      </span>
                      {c ? (
                        <span className="bv-type-label text-fg-muted">
                          {cancelled
                            ? t("events.class.page.cancelled")
                            : c.spotsLeft === 0
                              ? t("events.class.page.full")
                              : c.spotsLeft != null
                                ? t("events.class.page.spots", { count: c.spotsLeft })
                                : ""}
                          {c.substitute && c.instructorName && !cancelled
                            ? `${c.spotsLeft != null ? " · " : ""}${t("events.class.page.substitute", { name: c.instructorName })}`
                            : ""}
                        </span>
                      ) : null}
                    </Link>
                  </li>
                );
              })}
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

        {description || highlights.length > 0 ? (
          <section className="flex flex-col gap-3">
            <h2 className="bv-type-title1 text-fg">{t("event.about")}</h2>
            {description ? (
              <ReadMore text={description} more={t("event.readMore")} less={t("event.readLess")} />
            ) : null}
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
            <h2 className="bv-type-title1 text-fg">{t("event.agenda")}</h2>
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
            <h2 className="bv-type-title1 text-fg">{t("event.lineup")}</h2>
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
            <h2 className="bv-type-title1 text-fg">{t("event.faqs")}</h2>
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

        {reviews ? (
          <EventReviewsSection
            page={reviews}
            language={language}
            organizer={organizer}
            event={event}
            organizerName={e.organizer.name}
            signedIn={me !== undefined}
          />
        ) : null}

        <section className="flex flex-col gap-2">
          <h2 className="bv-type-title1 text-fg">{t("event.good")}</h2>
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
            <h2 className="bv-type-title1 text-fg">{t("event.links")}</h2>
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
