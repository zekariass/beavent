// Server-only: what the signed-in person may do for the event-services side of a business (docs/11 §7).
import { vendorRightsOf, type VendorRights } from "@beavent/venue/vendors-console";
import { portalApi, unwrap } from "@/lib/business/session";

export interface VendorAccess {
  /** The business offers event services (the `VENDOR` capability is on). */
  enabled: boolean;
  rights: VendorRights;
}

/**
 * The person's rights in this business, from their membership in `GET /v1/me` (an owner holds every permission). The
 * server enforces each right again on every call; this only decides what the pages offer.
 */
export async function vendorAccess(language: string, orgId: string): Promise<VendorAccess> {
  const me = unwrap(await (await portalApi(language)).GET("/v1/me"));
  const member = me.memberships.find((m) => m.orgId === orgId);
  if (!member) return { enabled: false, rights: { manage: false, quotes: false, cancel: false } };
  return { enabled: member.capabilities.includes("VENDOR"), rights: vendorRightsOf(member) };
}

/** Whether a page may be shown: the capability is on and the person holds the right the page needs. */
export const mayOpen = (access: VendorAccess, need: "manage" | "quotes"): boolean =>
  access.enabled && access.rights[need];
