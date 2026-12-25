import type { Schemas } from "@beavent/api-client";
import { Row, StatusLabel, useApp } from "@beavent/native";
import { useRouter } from "expo-router";

import { useVendorFormat } from "@/components/vendors/format";
import { bookingStatus } from "@/logic/vendors";

/** One booking: the customer and guests, the day (both calendars) and place, and where the payment stands. */
export function BookingRow({ booking }: { booking: Schemas["VendorBooking"] }) {
  const { t } = useApp();
  const router = useRouter();
  const f = useVendorFormat();
  const day = f.shortDay(booking.eventOn);
  const status = bookingStatus(booking);
  const title = [booking.customerName, booking.guests ? f.guests(booking.guests) : null]
    .filter(Boolean)
    .join(" \u00B7 ");
  return (
    <Row
      title={title || booking.description}
      subtitle={[
        `${day.primary} (${day.secondary})${booking.place ? ` \u00B7 ${booking.place}` : ""}`,
        booking.description,
      ].join("\n")}
      trailing={<StatusLabel tone={status.tone} label={t(status.key)} />}
      chevron
      accessibilityLabel={`${title}. ${day.primary}, ${day.secondary}. ${t(status.key)}`}
      onPress={() => router.push(`/vendors/booking/${booking.id}`)}
    />
  );
}
