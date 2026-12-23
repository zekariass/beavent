import Link from "next/link";
import { localized } from "@beavent/i18n";
import type { Language } from "@beavent/i18n";
import type { Schemas } from "@beavent/api-client";
import {
  StatusLabel,
  buttonClass,
  inputClass,
  secondaryButtonLargeClass,
  tableHeadClass,
  tableWrapClass,
  type StatusTone,
} from "@/components/business/ui";
import { translator } from "@/lib/i18n";
import { whenText } from "../when";
import { ExportForm, VoidTicketForm } from "./Operations";

type Page = Schemas["AttendeePage"];

export interface AttendeeFilters {
  q: string;
  date: string;
  ticket: string;
  status: string;
  checkedIn: string;
}

const STATUSES = ["VALID", "REFUNDED", "CANCELLED", "VOID"] as const;

/** The query the API takes for the filters (also what the spreadsheet is made from). */
export function apiQuery(f: AttendeeFilters): URLSearchParams {
  const q = new URLSearchParams();
  if (f.q) q.set("q", f.q);
  if (f.date) q.set("occurrenceId", f.date);
  if (f.ticket) q.set("ticketTypeId", f.ticket);
  if (f.status) q.set("status", f.status);
  if (f.checkedIn) q.set("checkedIn", f.checkedIn);
  return q;
}

const statusTone = (status: string): StatusTone =>
  status === "VALID" ? "success" : status === "REFUNDED" ? "info" : "neutral";
const row =
  "md:grid md:grid-cols-[minmax(0,2fr)_minmax(0,1.2fr)_minmax(0,1.5fr)_minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1fr)] md:gap-x-4";

/**
 * Who is coming: a search and filters (a plain GET form, so the address says what is shown), the tickets in rows with
 * their status and check-in, and the next page by its cursor.
 */
export function AttendeeList({
  page,
  filters,
  cursor,
  base,
  language,
  zone,
  orgId,
  eventId,
  dates,
  types,
  anyTickets,
}: {
  page: Page;
  filters: AttendeeFilters;
  cursor: string;
  base: string;
  language: Language;
  zone: string;
  orgId: string;
  eventId: string;
  dates: { id: string; label: string }[];
  types: { id: string; label: string }[];
  /** Whether the event has any ticket at all, to tell "none yet" from "none match". */
  anyTickets: boolean;
}) {
  const t = translator(language);
  const here = (extra: Record<string, string>) => {
    const out = new URLSearchParams({ step: "attendees" });
    if (filters.q) out.set("find", filters.q);
    for (const [k, v] of [
      ["date", filters.date],
      ["ticket", filters.ticket],
      ["status", filters.status],
      ["in", filters.checkedIn],
    ] as const) {
      if (v) out.set(k, v);
    }
    for (const [k, v] of Object.entries(extra)) out.set(k, v);
    return `${base}?${out.toString()}`;
  };
  const filtered = Boolean(
    filters.q || filters.date || filters.ticket || filters.status || filters.checkedIn,
  );
  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <form method="get" className="flex flex-col gap-4">
        <input type="hidden" name="step" value="attendees" />
        <label className="flex flex-col gap-2">
          <span className="bv-type-label">{t("events.ops.attendees.search")}</span>
          <input
            type="search"
            name="find"
            defaultValue={filters.q}
            maxLength={100}
            className={inputClass}
          />
        </label>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {dates.length > 1 ? (
            <label className="flex flex-col gap-2">
              <span className="bv-type-label">{t("events.ops.attendees.date")}</span>
              <select name="date" defaultValue={filters.date} className={inputClass}>
                <option value="">{t("events.ops.attendees.all")}</option>
                {dates.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {types.length > 1 ? (
            <label className="flex flex-col gap-2">
              <span className="bv-type-label">{t("events.ops.attendees.ticket")}</span>
              <select name="ticket" defaultValue={filters.ticket} className={inputClass}>
                <option value="">{t("events.ops.attendees.all")}</option>
                {types.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.label}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <label className="flex flex-col gap-2">
            <span className="bv-type-label">{t("events.ops.attendees.status")}</span>
            <select name="status" defaultValue={filters.status} className={inputClass}>
              <option value="">{t("events.ops.attendees.all")}</option>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`events.ops.status.${s}`)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-2">
            <span className="bv-type-label">{t("events.ops.attendees.checkIn")}</span>
            <select name="in" defaultValue={filters.checkedIn} className={inputClass}>
              <option value="">{t("events.ops.attendees.all")}</option>
              <option value="true">{t("events.ops.checkIn.INSIDE")}</option>
              <option value="false">{t("events.ops.checkIn.NOT_ARRIVED")}</option>
            </select>
          </label>
        </div>
        <div className="flex flex-wrap gap-3">
          <button className={buttonClass}>{t("events.ops.attendees.show")}</button>
          {filtered ? (
            <Link href={`${base}?step=attendees`} className={secondaryButtonLargeClass}>
              {t("events.ops.attendees.clear")}
            </Link>
          ) : null}
        </div>
      </form>

      <div className="flex flex-col gap-3">
        <p className="bv-type-label text-fg-muted tabular-nums">
          {t("events.ops.attendees.count", { count: page.matching })}
        </p>
        {page.matching > 0 ? (
          <ExportForm
            language={language}
            orgId={orgId}
            eventId={eventId}
            filters={apiQuery(filters).toString()}
          />
        ) : null}
      </div>

      {page.items.length === 0 ? (
        <div className="flex flex-col gap-2">
          <h2 className="bv-type-title2">
            {t(
              anyTickets || filtered
                ? "events.ops.attendees.empty.title"
                : "events.ops.attendees.none.title",
            )}
          </h2>
          <p className="bv-type-body text-fg-muted">
            {t(
              anyTickets || filtered
                ? "events.ops.attendees.empty.body"
                : "events.ops.attendees.none.body",
            )}
          </p>
        </div>
      ) : (
        <div className={tableWrapClass}>
          <div className={`${row} ${tableHeadClass} hidden px-4 py-3 md:grid`}>
            <span>{t("events.ops.attendees.colHolder")}</span>
            <span>{t("events.ops.attendees.colSerial")}</span>
            <span>{t("events.ops.attendees.ticket")}</span>
            <span>{t("events.ops.attendees.colOrder")}</span>
            <span>{t("events.ops.attendees.status")}</span>
            <span>{t("events.ops.attendees.checkIn")}</span>
          </div>
          <ul className="divide-y divide-border border-t border-border">
            {page.items.map((a) => (
              <li key={a.ticketId} className="flex flex-col gap-2 px-4 py-3">
                <div className={`${row} flex flex-col gap-1 md:items-baseline`}>
                  <span className="bv-type-label-strong">
                    {a.holderName ?? t("events.ops.attendees.noName")}
                  </span>
                  <span className="bv-type-body bv-numeric text-fg-muted">{a.serial}</span>
                  <span className="bv-type-body text-fg-muted">
                    {localized(a.ticketType, language)}
                  </span>
                  <span className="bv-type-body text-fg-muted">
                    <span className="md:hidden">{t("events.ops.attendees.colOrder")} </span>
                    {a.orderNumber}
                  </span>
                  <span>
                    <StatusLabel tone={statusTone(a.status)}>
                      {t(`events.ops.status.${a.status}`)}
                    </StatusLabel>
                  </span>
                  <span className="bv-type-body text-fg-muted">
                    {t(`events.ops.checkIn.${a.checkIn}`)}
                  </span>
                </div>
                {dates.length > 1 && a.startsAt ? (
                  <p className="bv-type-caption text-fg-muted">
                    {whenText(a.startsAt, a.timezone ?? zone, language)}
                  </p>
                ) : null}
                {a.phone ? <p className="bv-type-caption tabular-nums">{a.phone}</p> : null}
                {a.answers.length > 0 ? (
                  <dl className="flex flex-col gap-1">
                    {a.answers.map((x) => (
                      <div key={x.questionId} className="flex flex-wrap gap-x-2">
                        <dt className="bv-type-caption text-fg-muted">
                          {localized(x.question, language)}
                        </dt>
                        <dd className="bv-type-caption text-fg">
                          {x.choice ? localized(x.choice, language) : (x.text ?? "")}
                        </dd>
                      </div>
                    ))}
                  </dl>
                ) : null}
                {a.extras.length > 0 ? (
                  <p className="bv-type-caption text-fg">
                    {t("events.attendees.extras", {
                      items: a.extras
                        .map((x) => `${x.quantity} × ${localized(x.name, language)}`)
                        .join(", "),
                    })}
                  </p>
                ) : null}
                {a.voidReason ? (
                  <p className="bv-type-caption text-fg-muted">{a.voidReason}</p>
                ) : null}
                {a.status === "VALID" ? (
                  <VoidTicketForm
                    language={language}
                    orgId={orgId}
                    eventId={eventId}
                    ticketId={a.ticketId}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      )}

      {cursor || page.nextCursor ? (
        <nav className="flex flex-wrap gap-3" aria-label={t("events.ops.step.attendees")}>
          {cursor ? (
            <Link href={here({})} className={secondaryButtonLargeClass}>
              {t("events.ops.attendees.first")}
            </Link>
          ) : null}
          {page.nextCursor ? (
            <Link href={here({ cursor: page.nextCursor })} className={secondaryButtonLargeClass}>
              {t("events.ops.attendees.next")}
            </Link>
          ) : null}
        </nav>
      ) : null}
    </div>
  );
}
