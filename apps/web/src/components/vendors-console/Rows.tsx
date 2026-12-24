import Link from "next/link";
import type { Language } from "@beavent/i18n";
import { bookingStatus, leadStatus, replyLabel } from "@beavent/venue/vendors-console";
import { Chevron, StatusLabel, rowLinkClass } from "@/components/business/ui";
import { vendorFormat } from "@/lib/vendors-console/format";
import type { Lead, VendorBooking } from "@/lib/vendors-console/data";

/**
 * One request in the inbox (Figma V-08): "Wedding · 150 guests", the day (both calendars) and the place, the budget and
 * when it was asked. A new request whose reply-by time is near says "Reply today" ("Reply is late" once past); the other
 * tabs say the request's own status. A request not opened yet is bold.
 */
export function LeadRow({
  language,
  orgId,
  lead,
  now,
}: {
  language: Language;
  orgId: string;
  lead: Lead;
  now: number;
}) {
  const f = vendorFormat(language);
  const { t } = f;
  const day = f.day(lead.eventOn);
  const reply = replyLabel(lead, now);
  const status = leadStatus(lead);
  const budget = lead.budget
    ? t("vendorConsole.budget", { amount: f.money(lead.budget) })
    : t("vendorConsole.noBudget");
  const asked = f.asked(f.askedAt(lead.createdAt, lead.timezone, now));
  return (
    <Link
      href={`/${language}/business/o/${orgId}/vendors/requests/${lead.id}`}
      className={rowLinkClass}
    >
      <span className="flex min-w-0 flex-1 flex-col">
        <span className={`bv-type-body ${lead.seen ? "" : "font-semibold"}`}>
          {f.eventType(lead.eventType)} {"\u00B7"} {f.guests(lead.guests)}
        </span>
        <span className="bv-type-caption text-fg-muted">
          {day.primary} ({day.secondary}) {"\u00B7"} {lead.place}
        </span>
        <span className="bv-type-caption text-fg-muted">
          {budget} {"\u00B7"} {asked}
        </span>
      </span>
      {reply ? (
        <StatusLabel tone={reply === "late" ? "danger" : "warning"}>
          {t(reply === "late" ? "vendorConsole.reply.late" : "vendorConsole.reply.today")}
        </StatusLabel>
      ) : lead.status === "NEW" ? null : (
        <StatusLabel tone={status.tone}>{t(status.key)}</StatusLabel>
      )}
      <Chevron />
    </Link>
  );
}

/** One booking: the customer and guests, the day and place, what was agreed, and where the payment stands. */
export function BookingRow({
  language,
  orgId,
  booking,
}: {
  language: Language;
  orgId: string;
  booking: VendorBooking;
}) {
  const f = vendorFormat(language);
  const day = f.day(booking.eventOn);
  const status = bookingStatus(booking);
  const title = [booking.customerName, booking.guests ? f.guests(booking.guests) : null]
    .filter(Boolean)
    .join(" \u00B7 ");
  return (
    <Link
      href={`/${language}/business/o/${orgId}/vendors/bookings/${booking.id}`}
      className={rowLinkClass}
    >
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="bv-type-body font-semibold">{title || booking.description}</span>
        <span className="bv-type-caption text-fg-muted">
          {day.primary} ({day.secondary}){booking.place ? ` \u00B7 ${booking.place}` : ""}
        </span>
        <span className="bv-type-caption text-fg-muted">{booking.description}</span>
      </span>
      <StatusLabel tone={status.tone}>{f.t(status.key)}</StatusLabel>
      <Chevron />
    </Link>
  );
}
