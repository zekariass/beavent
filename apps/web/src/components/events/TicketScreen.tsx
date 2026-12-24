import type { Language } from "@beavent/i18n";
import { localized } from "@beavent/i18n";
import { color } from "@beavent/ui";
import { eventStartText } from "@beavent/venue";
import Link from "next/link";
import QRCode from "qrcode";
import { AddToCalendar } from "@/components/AddToCalendar";
import { EventStateBanner } from "@/components/events/EventStateBanner";
import { quietClass, secondaryClass } from "@/components/events/classes";
import { Notice } from "@/components/events/ui";
import { OfflineNote } from "@/components/events/OfflineNote";
import { TransferTicket } from "@/components/events/TransferTicket";
import { holderEventState } from "@/lib/events/holder-state";
import type { Ticket, TicketMode } from "@/lib/events/tickets";
import { translator } from "@/lib/i18n";

/**
 * One ticket as shown at the door (E-11): the QR code large on a fixed white panel (cameras need dark modules on a light
 * ground in both themes), the serial under it, the event and its time in both calendars, then what the person can do.
 * The QR is drawn here from the secret the API returned for the holder; the secret is on this page and nowhere else.
 * Every state has its own words: valid, used, taken back (refunded, cancelled, voided), given away and waiting.
 */
export async function TicketScreen({
  language,
  ticket,
  mode,
  backHref,
}: {
  language: Language;
  ticket: Ticket;
  mode: TicketMode;
  backHref: string;
}) {
  const t = translator(language);
  const { event } = ticket;
  const taken = ticket.status !== "VALID";
  const away = ticket.transferredAway != null;
  const showCode = !taken && !away && ticket.qrSecret != null;
  const svg = showCode
    ? await QRCode.toString(ticket.qrSecret!, {
        type: "svg",
        errorCorrectionLevel: "M",
        margin: 2,
        color: { dark: color.light.text, light: color.light.background },
      })
    : null;
  const typeName = localized(ticket.ticketType.name, language);
  const when = eventStartText(event.startsAt, event.timezone, language);
  const eventHref = `/${language}/e/${event.organizerSlug}/${event.eventSlug}`;
  const orderHref = `/${language}/tickets/order/${ticket.orderId}`;
  const standing = await holderEventState(event.organizerSlug, event.eventSlug);

  return (
    <div className="flex flex-col gap-6">
      <Link href={backHref} className={quietClass}>
        {t("events.ticket.back")}
      </Link>
      <header className="flex flex-col gap-1">
        <h1 className="bv-display-m">{event.title}</h1>
        <p className="bv-type-body text-fg-muted">{when}</p>
      </header>

      {!away ? (
        <EventStateBanner
          language={language}
          state={standing.state}
          timezone={event.timezone}
          newStartsAt={standing.newStartsAt}
          paid
        >
          {standing.state === "postponed" && standing.refundOpen ? (
            <Link href={orderHref} className={`${secondaryClass} self-start`}>
              {t("web.event.keepOrRefund")}
            </Link>
          ) : null}
        </EventStateBanner>
      ) : null}

      {away ? (
        <section className="flex flex-col gap-2 rounded-xl bg-surface px-4 py-6">
          <h2 className="bv-type-title2 text-fg">
            {ticket.transferredAway?.toName
              ? t("events.ticket.away.title", { name: ticket.transferredAway.toName })
              : t("events.ticket.away.titleSomeone")}
          </h2>
          <p className="bv-type-body text-fg-muted">{t("events.ticket.away.body")}</p>
        </section>
      ) : taken ? (
        <section className="flex flex-col gap-2 rounded-xl bg-danger-subtle px-4 py-6">
          <h2 className="bv-type-title2 text-fg">
            {t(`events.ticket.void.${ticket.status as "REFUNDED" | "CANCELLED" | "VOID"}`)}
          </h2>
          <p className="bv-type-caption text-fg-muted">
            {t("events.ticket.serial")} {ticket.serial}
          </p>
        </section>
      ) : (
        <>
          {ticket.used ? (
            <Notice tone="info">
              <p className="bv-type-label">{t("events.ticket.used.title")}</p>
              <p>{t("events.ticket.used.body")}</p>
            </Notice>
          ) : null}
          <section
            className="flex w-full max-w-sm flex-col items-center gap-4 self-center rounded-xl border border-border p-6"
            // Fixed on purpose, in both themes: a camera reads dark modules on a light ground.
            style={{ backgroundColor: color.light.background, color: color.light.text }}
          >
            {svg ? (
              <div
                role="img"
                aria-label={t("events.ticket.qr")}
                className="aspect-square w-full max-w-64 [&>svg]:size-full"
                dangerouslySetInnerHTML={{ __html: svg }}
              />
            ) : null}
            <p
              className="bv-type-title2 text-center tabular-nums"
              style={{ letterSpacing: "0.05em" }}
              aria-label={`${t("events.ticket.serial")} ${ticket.serial}`}
            >
              {ticket.serial}
            </p>
          </section>
          <p className="bv-type-caption text-fg-muted">{t("events.ticket.qrHint")}</p>
          <OfflineNote language={language} />
        </>
      )}

      <dl className="divide-y divide-border border-y border-border">
        <div className="flex min-h-14 items-center justify-between gap-4 py-3">
          <dt className="bv-type-label text-fg-muted">{t("events.ticket.type")}</dt>
          <dd className="bv-type-body text-end text-fg">{typeName}</dd>
        </div>
        {ticket.holderName ? (
          <div className="flex min-h-14 items-center justify-between gap-4 py-3">
            <dt className="bv-type-label text-fg-muted">{t("events.ticket.holder")}</dt>
            <dd className="bv-type-body text-end text-fg">{ticket.holderName}</dd>
          </div>
        ) : null}
        <div className="flex min-h-14 items-center justify-between gap-4 py-3">
          <dt className="bv-type-label text-fg-muted">{t("events.ticket.serial")}</dt>
          <dd className="bv-type-body text-end text-fg tabular-nums">{ticket.serial}</dd>
        </div>
      </dl>
      <p className="bv-type-caption -mt-3 text-fg-muted">{t("events.ticket.serialHint")}</p>

      {!away && !taken ? <TransferTicket language={language} mode={mode} ticket={ticket} /> : null}

      {!taken && !away ? (
        <AddToCalendar
          language={language}
          calendarPath={ticket.calendarPath}
          entry={{
            title: event.title,
            start: event.startsAt,
            end:
              ticket.endsAt ?? new Date(Date.parse(event.startsAt) + 3 * 3_600_000).toISOString(),
            where: ticket.place
              ? [
                  ticket.place.name,
                  ticket.place.landmark,
                  ticket.place.addressLine,
                  ticket.place.city,
                ]
                  .filter(Boolean)
                  .join(", ")
              : undefined,
          }}
        />
      ) : null}

      {mode === "me" && (ticket.review?.state === "ELIGIBLE" || ticket.review?.state === "DONE") ? (
        <Link
          href={`/${language}/account/reviews#event-${event.eventId}`}
          className="flex min-h-14 flex-col justify-center gap-0.5 border-y border-border py-3 hover:bg-surface focus-visible:outline-2 focus-visible:outline-focus"
        >
          <span className="bv-type-body text-fg">
            {t(
              ticket.review.state === "ELIGIBLE"
                ? "eventReviews.prompt.write"
                : "eventReviews.prompt.done",
            )}
          </span>
          {ticket.review.state === "ELIGIBLE" ? (
            <span className="bv-type-caption text-fg-muted">{t("eventReviews.prompt.hint")}</span>
          ) : null}
        </Link>
      ) : null}

      <nav className="flex flex-wrap gap-x-6">
        <Link href={eventHref} className={quietClass}>
          {t("events.ticket.event")}
        </Link>
        <span className="bv-type-caption inline-flex min-h-12 items-center text-fg-muted">
          {t("events.ticket.order", { number: ticket.orderNumber })}
        </span>
      </nav>
    </div>
  );
}
