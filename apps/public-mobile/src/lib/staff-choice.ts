// Who does the booking: the professionals who can do every chosen service, and what the availability and hold requests
// say about the person's choice. Same rule as the web flow (`BookingFlow.tsx`): one choice for the whole booking, and
// "anyone" (no staff id) unless the chosen professional can do every service.
import type { Venue } from "@beavent/venue";

export interface PickedService {
  serviceId: string;
  variantId: string;
  addonIds: string[];
}

export type ItemChoice = { variantId: string; addonIds: string[]; staffId?: string };

type Pro = Venue["team"][number];

/** The team members who do every one of the picked services. */
export function prosFor<T extends Pick<Pro, "serviceIds">>(
  team: readonly T[],
  picked: readonly Pick<PickedService, "serviceId">[],
): T[] {
  return team.filter((p) => picked.every((x) => p.serviceIds.includes(x.serviceId)));
}

/** The "With" row is shown when there is a real choice: more than one professional does it all. */
export const showsStaffChoice = (pros: readonly unknown[]): boolean => pros.length > 1;

/** The items of an availability or hold request; the staff id goes on each item only for a professional who can do them all. */
export function itemChoices(
  picked: readonly PickedService[],
  staffId: string | null,
  pros: readonly Pick<Pro, "id">[],
): ItemChoice[] {
  const staff = staffId && pros.some((p) => p.id === staffId) ? { staffId } : {};
  return picked.map((p) => ({ variantId: p.variantId, addonIds: p.addonIds, ...staff }));
}
