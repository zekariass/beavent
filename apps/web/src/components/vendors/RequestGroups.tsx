import Link from "next/link";
import type { Language } from "@beavent/i18n";
import {
  dualDay,
  money,
  quoteRequestsPath,
  shortDay,
  vendorBookingPath,
  type AnswerRow,
  type QuoteGroup,
  type QuoteRequest,
} from "@beavent/venue/vendors";
import { defaultDisplayPreferences, formatDualDate } from "@beavent/calendar";
import { calendarLanguage } from "@beavent/venue";
import { Icon } from "@/components/Icon";
import { AnswerLabel } from "@/components/vendors/AnswerLabel";
import { translator } from "@/lib/i18n";

const link =
  "flex min-h-16 items-center justify-between gap-4 py-3 focus-visible:outline-2 focus-visible:outline-focus";

/** The requests still being decided: each with its title, where, and a row for every vendor asked with what it said. */
export function RequestGroups({ groups, language }: { groups: QuoteGroup[]; language: Language }) {
  const t = translator(language);
  return (
    <>
      {groups.map(({ request, rows, quotes }) => (
        <section key={request.id} className="flex flex-col gap-1">
          <h3 className="bv-type-title2 text-fg">
            {t("eventServices.quotes.groupTitle", {
              type: t(`eventType.${request.eventType}`),
              date: shortDay(request.eventOn, language),
            })}
          </h3>
          <p className="bv-type-caption text-fg-muted">
            {[
              dualDay(request.eventOn, language, { weekday: true, year: false }).secondary,
              t("eventServices.quotes.groupSub", { guests: request.guests, place: request.place }),
            ].join(" \u00B7 ")}
          </p>
          <ul className="mt-2 divide-y divide-border border-y border-border">
            {rows.map((row) => (
              <li key={row.vendor.leadId}>
                <Link
                  href={`${quoteRequestsPath(language, request.id)}${
                    row.vendor.quote ? `?quote=${row.vendor.quote.id}` : ""
                  }`}
                  className={link}
                >
                  <VendorRowText row={row} request={request} language={language} />
                  <span className="flex shrink-0 items-center gap-2 text-fg-muted">
                    <AnswerLabel state={row.state} t={t} />
                    <Icon name="chevronRight" size={18} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          {quotes >= 2 ? (
            <Link
              href={quoteRequestsPath(language, request.id)}
              className="bv-type-label mt-2 inline-flex min-h-12 items-center self-start rounded-md border border-border-strong bg-surface-raised px-5 text-fg hover:bg-surface focus-visible:outline-2 focus-visible:outline-focus"
            >
              {t("eventServices.quotes.compare", { count: quotes })}
            </Link>
          ) : null}
        </section>
      ))}
    </>
  );
}

function VendorRowText({
  row,
  request,
  language,
}: {
  row: AnswerRow;
  request: QuoteRequest;
  language: Language;
}) {
  const t = translator(language);
  const { vendor, state } = row;
  const quote = vendor.quote;
  const sub =
    (state === "new" || state === "accepted") && quote
      ? t("eventServices.quotes.rowSub", {
          total: money(quote.total, language),
          deposit: money(quote.deposit, language),
        })
      : state === "waiting"
        ? t("eventServices.quotes.asked", {
            date: formatDualDate(
              request.createdAt,
              defaultDisplayPreferences(calendarLanguage(language), request.timezone),
              { weekday: true, year: false },
            ).primary,
          })
        : undefined;
  return (
    <span className="flex min-w-0 flex-col gap-1">
      <span className="bv-type-body text-fg">{vendor.vendorName}</span>
      {sub ? <span className="bv-type-caption text-fg-muted">{sub}</span> : null}
    </span>
  );
}

/** Requests that ended (booked, withdrawn, date passed): one plain row each, to the booking when there is one. */
export function EarlierRequests({
  requests,
  language,
}: {
  requests: QuoteRequest[];
  language: Language;
}) {
  const t = translator(language);
  return (
    <ul className="divide-y divide-border border-y border-border">
      {requests.map((request) => (
        <li key={request.id}>
          <Link
            href={
              request.booking
                ? vendorBookingPath(language, request.booking.id)
                : quoteRequestsPath(language, request.id)
            }
            className={link}
          >
            <span className="flex min-w-0 flex-col gap-1">
              <span className="bv-type-body text-fg">
                {t("eventServices.quotes.groupTitle", {
                  type: t(`eventType.${request.eventType}`),
                  date: shortDay(request.eventOn, language),
                })}
              </span>
              <span className="bv-type-caption text-fg-muted">
                {t(`eventServices.request.${request.status}`)}
              </span>
            </span>
            <span className="shrink-0 text-fg-muted">
              <Icon name="chevronRight" size={18} />
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
