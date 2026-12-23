import { Divider, ListRow, Section, useApp } from "@beavent/native";
import { layout } from "@beavent/ui";
import { todayIn } from "@beavent/venue";
import { useRouter } from "expo-router";
import { View } from "react-native";

import { dualDay, money, type VendorBooking } from "@/vendors/model";

/** Whether a booking belongs to "Upcoming": being paid, or confirmed and the event day not over. */
export function isUpcoming(booking: VendorBooking, now: number): boolean {
  return (
    (booking.status === "HELD" || booking.status === "CONFIRMED") &&
    booking.eventOn >= todayIn(booking.timezone, new Date(now))
  );
}

/**
 * The person's event-service bookings in the Bookings scope (next to tickets and appointments): vendor, the day in both
 * calendars and the status; a row opens the booking. Upcoming first, past on the other chip.
 */
export function VendorBookingsSection({
  bookings,
  past,
  now,
}: {
  bookings: VendorBooking[];
  past: boolean;
  now: number;
}) {
  const { t, language } = useApp();
  const router = useRouter();
  const shown = bookings
    .filter((b) => isUpcoming(b, now) !== past)
    .sort((a, b) =>
      past ? b.eventOn.localeCompare(a.eventOn) : a.eventOn.localeCompare(b.eventOn),
    );
  if (shown.length === 0) return null;
  return (
    <Section title={t("eventServices.bookings.title")}>
      <View style={{ marginHorizontal: -layout.gutter }}>
        {shown.map((b, k) => (
          <View key={b.id}>
            {k > 0 && <Divider />}
            <ListRow
              title={b.vendorName ?? b.description}
              subtitle={[
                dualDay(b.eventOn, language, { weekday: true, year: false }).primary,
                b.status === "CONFIRMED"
                  ? money(b.total, language)
                  : t(`eventServices.booking.status.${b.status}`),
              ].join(" · ")}
              trailing={b.status === "HELD" ? t("payment.dueNow") : undefined}
              trailingTone="warning"
              chevron
              onPress={() =>
                router.push({ pathname: "/vendor-booking/[id]", params: { id: b.id } })
              }
            />
          </View>
        ))}
      </View>
    </Section>
  );
}
