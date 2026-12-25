import { defaultDisplayPreferences, formatDualDate } from "@beavent/calendar";
import { calendarLanguage, eventStartText, pick } from "@beavent/venue";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { SiteHeader } from "@/components/SiteHeader";
import { PhoneSignIn } from "@/components/customer/PhoneSignIn";
import { quietClass, secondaryClass } from "@/components/events/classes";
import { customerApi } from "@/lib/customer/session";
import { routeLanguage, translator } from "@/lib/i18n";
import { EventWaitlistActions } from "./EventWaitlistActions";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/**
 * A place on an event's waitlist. With an open offer: "Tickets came back for you", how many, the time left and Buy
 * tickets / Let them go. While waiting: the number in line and Leave the waitlist. Ended: why, and Join again or See
 * the event. The offer message links here.
 */
export default async function EventWaitlistEntryPage({
  params,
}: PageProps<"/[lang]/account/event-waitlist/[entryId]">) {
  await connection();
  const { lang, entryId } = await params;
  const language = routeLanguage(lang);
  const t = translator(language);
  const api = await customerApi(language);
  const path = `/account/event-waitlist/${entryId}`;
  const back = (
    <Link
      href={`/${language}/account/bookings`}
      className="bv-type-label inline-flex min-h-12 items-center self-start text-fg-muted hover:text-fg"
    >
      ‹ {t("nav.bookings")}
    </Link>
  );
  if (!api) {
    return (
      <div className="flex min-h-full flex-1 flex-col">
        <SiteHeader language={language} path={path} />
        <main className="bv-column max-w-4xl flex flex-1 flex-col gap-6 py-6">
          {back}
          <h1 className="bv-display-m text-fg">{t("event-waitlist.title")}</h1>
          <p className="bv-type-body text-fg">{t("event-waitlist.signedOut")}</p>
          <PhoneSignIn language={language} />
        </main>
      </div>
    );
  }
  const { data: entry, response } = await api.GET("/v1/me/event-waitlist/{entryId}", {
    params: { path: { entryId } },
  });
  if (!entry && response.status !== 404)
    throw new Error(`event waitlist entry: ${response.status}`);
  if (!entry) notFound();
  const ev = entry.event;
  const zone = ev.timezone ?? "Africa/Addis_Ababa";
  const offer = entry.status === "OFFERED" && entry.offer?.status === "OPEN" ? entry.offer : null;
  const active = entry.status === "WAITING" || entry.status === "OFFERED";
  const eventHref = `/${language}/e/${ev.organizerSlug}/${ev.eventSlug}${ev.occurrenceId ? `?date=${ev.occurrenceId}` : ""}`;
  const buyHref = `/${language}/e/${ev.organizerSlug}/${ev.eventSlug}?${new URLSearchParams({
    ...(ev.occurrenceId ? { date: ev.occurrenceId } : {}),
    waitlist: entry.id,
  }).toString()}#tickets`;
  const ended =
    entry.status === "CONVERTED"
      ? t("event-waitlist.status.CONVERTED")
      : entry.closedReason === "WAITLIST_CLOSED" ||
          entry.closedReason === "OFFER_EXPIRED" ||
          entry.closedReason === "SALES_ENDED"
        ? t(`event-waitlist.closed.${entry.closedReason}`)
        : entry.status === "EXPIRED"
          ? t("event-waitlist.status.EXPIRED")
          : t("event-waitlist.status.CANCELLED");
  const again =
    entry.closedReason === "OFFER_EXPIRED" ||
    entry.closedReason === "LEFT" ||
    entry.status === "CANCELLED"
      ? entry.closedReason !== "WAITLIST_CLOSED"
      : false;
  const ticket = pick(entry.ticketTypeName, language);
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <SiteHeader language={language} path={path} />
      <main className="bv-column max-w-4xl flex flex-1 flex-col gap-6 py-6">
        {back}
        <section className="flex flex-col gap-2">
          <p className="bv-type-label text-fg-muted">
            {offer
              ? t("event-waitlist.offer.title")
              : active
                ? t("event-waitlist.status.WAITING")
                : t("event-waitlist.title")}
          </p>
          <h1 className="bv-display-m text-fg">{ev.title}</h1>
          <p className="bv-type-body text-fg">
            {ev.startsAt ? eventStartText(ev.startsAt, zone, language) : null}
          </p>
          {ev.startsAt ? (
            <p className="bv-type-caption text-fg-muted">
              {
                formatDualDate(
                  ev.startsAt,
                  { ...defaultDisplayPreferences(calendarLanguage(language)), timeZone: zone },
                  { weekday: true },
                ).secondary
              }
            </p>
          ) : null}
          <p className="bv-type-label text-fg-muted">{ev.organizerName}</p>
        </section>
        <section className="flex flex-col gap-1 border-y border-border py-3">
          <span className="bv-type-body text-fg">
            {t("event-waitlist.wanted", {
              // What is held, or what was bought from the offer; otherwise what was asked for.
              count:
                offer || (entry.status === "CONVERTED" && entry.offer)
                  ? (offer ?? entry.offer)!.quantity
                  : entry.quantity,
              ticket,
            })}
          </span>
          {entry.status === "WAITING" && entry.position ? (
            <span className="bv-type-label text-fg-muted">
              {t("event-waitlist.position", { position: entry.position })}
            </span>
          ) : null}
          {offer ? (
            <span className="bv-type-label text-fg-muted">
              {t("event-waitlist.offer.body", { count: offer.quantity })}
            </span>
          ) : null}
        </section>
        {active ? (
          <EventWaitlistActions
            language={language}
            entryId={entry.id}
            buyHref={buyHref}
            offer={offer ? { quantity: offer.quantity, expiresAt: offer.expiresAt } : null}
            zone={zone}
          />
        ) : (
          <section className="flex flex-col gap-3">
            <p role="status" className="bv-type-body text-fg">
              {ended}
            </p>
            {entry.status === "CONVERTED" && entry.offer?.orderId ? (
              <Link
                href={`/${language}/tickets/order/${entry.offer.orderId}`}
                className={`${secondaryClass} self-start`}
              >
                {t("events.tickets.title")}
              </Link>
            ) : null}
            <Link href={eventHref} className={again ? `${secondaryClass} self-start` : quietClass}>
              {again ? t("event-waitlist.joinAgain") : t("event-waitlist.seeEvent")}
            </Link>
          </section>
        )}
      </main>
    </div>
  );
}
