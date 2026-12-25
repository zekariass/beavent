/**
 * The vendor side of the event-vendor marketplace in the business app (docs/11-event-vendors.md): who sees the screens,
 * how a quote request, a booking and a month of availability are read (the last part is shared with the web console and
 * lives in `@beavent/venue/vendors-console`, re-exported here). The server enforces every right and computes every amount
 * again.
 */
import type { VendorRights } from "@beavent/venue/vendors-console";

import { isDoorOnly, orgCan, type AccessView, type MembershipView } from "./access.ts";

// --- Who sees the vendor screens ---------------------------------------------------------------------------------

export interface VendorOrg {
  orgId: string;
  orgName: string;
  rights: VendorRights;
}

export const vendorRights = (member: MembershipView): VendorRights => ({
  manage: orgCan(member, "vendor.manage"),
  quotes: orgCan(member, "vendor.quotes"),
  cancel: orgCan(member, "refunds.create"),
});

/**
 * The businesses a person may work for as an event vendor: the `VENDOR` capability is on and they hold a vendor
 * permission. Door-only members (check-in, box office) never qualify, whatever the business offers.
 */
export function vendorOrgs(access: AccessView): VendorOrg[] {
  if (isDoorOnly(access)) return [];
  return access.memberships
    .filter((m) => m.capabilities.includes("VENDOR"))
    .map((m) => ({ orgId: m.orgId, orgName: m.orgName, rights: vendorRights(m) }))
    .filter((org) => org.rights.manage || org.rights.quotes);
}

/** "Event services" in More: only when at least one business qualifies. */
export const showsVendorEntry = (access: AccessView): boolean => vendorOrgs(access).length > 0;

export type VendorSection = "requests" | "bookings" | "availability" | "profile";

/** The rows of the event-services hub, by right: the inbox, bookings and availability need `vendor.quotes`; settings `vendor.manage`. */
export function vendorSections(rights: VendorRights): VendorSection[] {
  const sections: VendorSection[] = [];
  if (rights.quotes) sections.push("requests", "bookings", "availability");
  if (rights.manage) sections.push("profile");
  return sections;
}

// The rest (the inbox, quotes, bookings, availability) is shared with the web console.
export * from "@beavent/venue/vendors-console";
