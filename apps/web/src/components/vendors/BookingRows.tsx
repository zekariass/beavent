import Link from "next/link";
import type { Language } from "@beavent/i18n";
import { dualDay, money, vendorBookingPath, type VendorBooking } from "@beavent/venue/vendors";
import { Icon } from "@/components/Icon";
import { translator } from "@/lib/i18n";

/** The person's event-service bookings as rows: the vendor, the day in both calendars, and the status or the total. */
export function BookingRows({
  bookings,
  language,
}: {
  bookings: VendorBooking[];
  language: Language;
}) {
  const t = translator(language);
  return (
    <ul className="divide-y divide-border border-y border-border">
      {bookings.map((b) => {
        const when = dualDay(b.eventOn, language, { weekday: true, year: false });
        return (
          <li key={b.id}>
            <Link
              href={vendorBookingPath(language, b.id)}
              className="flex min-h-16 items-center justify-between gap-4 py-3 focus-visible:outline-2 focus-visible:outline-focus"
            >
              <span className="flex min-w-0 flex-col gap-1">
                <span className="bv-type-body text-fg">{b.vendorName ?? b.description}</span>
                <span className="bv-type-caption text-fg-muted">
                  {[
                    `${when.primary} (${when.secondary})`,
                    b.status === "CONFIRMED"
                      ? money(b.total, language)
                      : t(`eventServices.booking.status.${b.status}`),
                  ].join(" · ")}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-2 text-fg-muted">
                {b.status === "HELD" ? (
                  <span className="bv-type-label text-primary">{t("payment.dueNow")}</span>
                ) : null}
                <Icon name="chevronRight" size={18} />
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
