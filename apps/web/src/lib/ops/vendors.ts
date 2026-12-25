import type { Language, MessageKey, Translate } from "@beavent/i18n";
import { formatDisplay, money } from "@beavent/money";

/** The states of a vendor listing as staff see them (docs/11 §9). */
export const VENDOR_STATES = ["LISTED", "NOT_LISTED", "PAUSED", "SUSPENDED"] as const;

/** The states of a vendor booking (docs/11 §4). */
export const VENDOR_BOOKING_STATES = [
  "HELD",
  "CONFIRMED",
  "COMPLETED",
  "CANCELLED",
  "EXPIRED",
] as const;

/** An amount as staff read it: all-in, no `.00`, the currency from the API (never a hard-coded symbol). */
export const amount = (value: { amountMinor: number; currency: string }, language: Language) =>
  formatDisplay(money(value.amountMinor, value.currency), language);

/** The tone of a listing state: suspended is red, paused amber, listed green, anything else grey. */
export const vendorStateTone = (state: string): "green" | "amber" | "red" | "grey" =>
  state === "LISTED"
    ? "green"
    : state === "SUSPENDED"
      ? "red"
      : state === "PAUSED"
        ? "amber"
        : "grey";

/** A listing state in the console's language; one this build has no words for is shown as it is. */
export function vendorStateText(t: Translate, state: string): string {
  const key = `admin.vendors.state.${state}` as MessageKey;
  const said = t(key);
  return said === key ? state : said;
}

/** Text for `admin.vendorBookings.<group>.<code>`; a code without words here is shown as it is. */
export function bookingCodeText(
  t: Translate,
  group: "kind" | "method" | "actor" | "by" | "settled",
  code: string,
): string {
  const key = `admin.vendorBookings.${group}.${code}` as MessageKey;
  const said = t(key);
  return said === key ? code : said;
}

/** What an audit entry about a vendor or one of its bookings is called; anything else is shown as its code. */
export const VENDOR_AUDIT_ACTIONS: Record<string, MessageKey> = {
  "vendor_listing.suspended": "admin.vendors.audit.suspended",
  "vendor_listing.restored": "admin.vendors.audit.restored",
  "vendor_booking.cancelled_by_staff": "admin.vendors.audit.cancelled",
  "vendor_booking.fee_waived": "admin.vendors.audit.feeWaived",
};
