/**
 * What the signed-in person may use in the business app (plan 7.1, MARKETPLACE_NAVIGATION.md §6). Pure: the answers of
 * `GET /v1/me` (organization-level permissions) and `GET /v1/me/door-assignments` (what an event assignment adds for
 * one event or one date) go in, which tabs and which actions come out. The server enforces every right again; this only
 * decides what to offer.
 */

/** The parts of a membership this module reads. */
export interface MembershipView {
  orgId: string;
  orgName: string;
  isOwner: boolean;
  capabilities: readonly string[];
  permissions: readonly string[];
}

/** The parts of one door assignment this module reads. */
export interface AssignmentView {
  orgId: string;
  eventId: string;
  occurrenceId?: string | undefined;
  role: string;
  permissions: readonly string[];
}

export interface AccessView {
  memberships: readonly MembershipView[];
  assignments: readonly AssignmentView[];
}

/** The tabs of the business app (DD13), by route name. */
export type TabName = "index" | "calendar" | "checkin" | "sales" | "more";

export const ALL_TABS: readonly TabName[] = ["index", "calendar", "checkin", "sales", "more"];

/** Organization-level right: held by the role, or by the owner (who holds every permission). */
export function orgCan(membership: MembershipView, permission: string): boolean {
  return membership.isOwner || membership.permissions.includes(permission);
}

const anyOrg = (access: AccessView, test: (m: MembershipView) => boolean) =>
  access.memberships.some(test);

/** What the door roles hold at organization level (`CHECK_IN_STAFF`, `BOX_OFFICE`, `EVENT_STAFF`): nothing else of the business. */
const DOOR_PERMISSIONS: readonly string[] = [
  "events.checkin",
  "events.attendees",
  "pos.sell",
  "pos.cash_drawer",
];

/**
 * The person works only at the door: they belong to a business but hold nothing of its own beyond the door's rights (the
 * `EVENT_STAFF` role has none, `CHECK_IN_STAFF` and `BOX_OFFICE` hold only door and box office permissions), so the app
 * offers them Check-in and More only. A person who is in no business at all is not door-only (they have nothing to show
 * but sign-in and "create a business on the web").
 */
export function isDoorOnly(access: AccessView): boolean {
  return (
    access.memberships.length > 0 &&
    access.memberships.every(
      (m) => !m.isOwner && m.permissions.every((p) => DOOR_PERMISSIONS.includes(p)),
    )
  );
}

/** The door tab set (DD13): what a phone paired as a door device offers, whoever (if anyone) is signed in on it. */
export const DOOR_TABS: readonly TabName[] = ["checkin", "more"];

/**
 * Routes a door device may open when nobody is signed in on it: its own Check-in and More tabs, the scanner, lookup and
 * door sale (`/door/*`) and the event screen its home links to (`/event/...`, which asks the server again for every
 * right). Everything else in the app (Today, calendar, sales, visits, refunds, the business's events list) belongs to a
 * signed-in person's role and is not offered to the device.
 */
export function doorDeviceMayOpen(pathname: string): boolean {
  return (
    pathname === "/checkin" ||
    pathname === "/more" ||
    pathname === "/door" ||
    pathname.startsWith("/door/") ||
    pathname.startsWith("/event/")
  );
}

export interface TabContext {
  /** A phone paired as a door device works signed out and in any account: Check-in is always there for it. */
  paired: boolean;
}

/**
 * Which tabs to show (MARKETPLACE_NAVIGATION.md §6):
 *  - Today and Calendar need a business role that holds more than the door; Calendar also the APPOINTMENTS capability
 *    and a calendar permission.
 *  - Check-in for the paired phone, anyone assigned to an event, and anyone whose organization role scans, sells or
 *    manages tickets in a business with the EVENTS capability.
 *  - Sales for the organization's own till (`pos.sell` or `pos.cash_drawer` at organization level).
 *  - More always.
 */
export function visibleTabs(access: AccessView, context: TabContext): TabName[] {
  // A paired phone whose account holds no business role is a door device and nothing more.
  if (context.paired && access.memberships.length === 0 && access.assignments.length === 0)
    return [...DOOR_TABS];
  const doorOnly = isDoorOnly(access);
  const calendar = anyOrg(
    access,
    (m) =>
      m.capabilities.includes("APPOINTMENTS") &&
      (orgCan(m, "calendar.view_all") || orgCan(m, "calendar.view_own")),
  );
  const checkIn =
    context.paired ||
    access.assignments.length > 0 ||
    anyOrg(
      access,
      (m) =>
        m.capabilities.includes("EVENTS") &&
        (orgCan(m, "events.checkin") || orgCan(m, "events.manage") || orgCan(m, "pos.sell")),
    );
  const sales = anyOrg(access, (m) => orgCan(m, "pos.sell") || orgCan(m, "pos.cash_drawer"));
  const wanted: Record<TabName, boolean> = {
    index: !doorOnly,
    calendar: !doorOnly && calendar,
    checkin: checkIn,
    sales: !doorOnly && sales,
    more: true,
  };
  return ALL_TABS.filter((tab) => wanted[tab]);
}

/** The tab to open on: Today when it is shown, else the first one that is. */
export function homeTab(tabs: readonly TabName[]): TabName {
  return tabs.includes("index") ? "index" : (tabs[0] ?? "more");
}

/**
 * Right at one event: the organization role (for the business that owns the event) or an assignment to the event or to
 * the given date. An assignment to other dates only does not count for a different date.
 */
export function canAtEvent(
  access: AccessView,
  at: { orgId: string; eventId: string; occurrenceId?: string | undefined },
  permission: string,
): boolean {
  const member = access.memberships.find((m) => m.orgId === at.orgId);
  if (member && orgCan(member, permission)) return true;
  return access.assignments.some(
    (a) =>
      a.orgId === at.orgId &&
      a.eventId === at.eventId &&
      a.permissions.includes(permission) &&
      (a.occurrenceId === undefined || a.occurrenceId === at.occurrenceId),
  );
}

/** The business's clients (list, search, add): `customers.view` in a business that takes appointments. */
export function canSeeClients(access: AccessView): boolean {
  return anyOrg(
    access,
    (m) => m.capabilities.includes("APPOINTMENTS") && orgCan(m, "customers.view"),
  );
}

/** The waitlist of the business's places: everyone's calendar (`calendar.view_all`) in a business that takes appointments. */
export function canSeeWaitlist(access: AccessView): boolean {
  return anyOrg(
    access,
    (m) => m.capabilities.includes("APPOINTMENTS") && orgCan(m, "calendar.view_all"),
  );
}

/**
 * Offering a waiting person a time by hand, in one business: booking at the front desk (`appointments.manage`, or
 * `appointments.manage_own` for the person's own time; the server checks whose time it is).
 */
export function canOfferFromWaitlist(access: AccessView, orgId: string): boolean {
  const m = access.memberships.find((x) => x.orgId === orgId);
  return !!m && (orgCan(m, "appointments.manage") || orgCan(m, "appointments.manage_own"));
}

/** The businesses whose reviews the person may read, answer and report (`reviews.respond`: owner, administrator, manager). */
export function reviewMemberships(access: AccessView): MembershipView[] {
  return access.memberships.filter((m) => orgCan(m, "reviews.respond"));
}

/**
 * The reviews of the business's places and events: read, answer, report. Offered in any business the person holds the
 * right in, whatever it does (an organizer with no places has its events' reviews).
 */
export function canSeeReviews(access: AccessView): boolean {
  return reviewMemberships(access).length > 0;
}

/** Balances and payouts, read only (`payouts.view`: finance, manager, viewer, administrator, owner). */
export function canSeePayouts(access: AccessView): boolean {
  return anyOrg(access, (m) => orgCan(m, "payouts.view"));
}

/** What the organizer of the business may do with its events (organization-level rights only). */
export function organizerRights(member: MembershipView | undefined) {
  const can = (permission: string) => !!member && orgCan(member, permission);
  return {
    list: can("events.manage"),
    attendees: can("events.attendees") || can("events.manage"),
    sales: can("events.manage") || can("reports.view"),
    lifecycle: can("events.publish"),
    voidTicket: can("events.manage"),
    refunds: can("refunds.create"),
  };
}

/** Which one of the assignments' dates to work today: the one under way, else the next, else the last. */
export function dateToWork<T extends { startsAt: string; endsAt: string }>(
  dates: readonly T[],
  now: number,
): T | undefined {
  const under = dates.find((d) => Date.parse(d.startsAt) <= now && now < Date.parse(d.endsAt));
  if (under) return under;
  const next = dates.find((d) => Date.parse(d.startsAt) > now);
  return next ?? dates[dates.length - 1];
}
