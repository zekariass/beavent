// Addresses that lead into the app. `beavent://ticket/<id>` and `beavent://ticket-offer/<id>` already open their screens
// (the scheme and the file routes do it). The web addresses of the same things, as the text messages and emails carry them,
// are mapped here, so that once the app is set as the handler of the web domain (universal links / app links) a tapped
// message opens the pass or the offer in the app instead of the browser. Anything else is left to the router as it is.

const LANGUAGE = "(?:am|en)";
const ID = "([0-9a-fA-F-]{36})";

/** The app route for a web address of the ticket pages, or `null` when it is not one. Query and `#` are ignored. */
export function appRouteForWebPath(path: string): string | null {
  let pathname = path;
  try {
    pathname = path.includes("://") ? new URL(path).pathname : path;
  } catch {
    return null;
  }
  pathname = pathname.split(/[?#]/)[0] ?? "";
  const ticket = new RegExp(`^/${LANGUAGE}/account/tickets/${ID}/?$`).exec(pathname);
  if (ticket) return `/ticket/${ticket[1]}`;
  if (new RegExp(`^/${LANGUAGE}/account/tickets/?$`).test(pathname)) return "/bookings";
  const offer = new RegExp(`^/${LANGUAGE}/tickets/transfer/${ID}/?$`).exec(pathname);
  if (offer) return `/ticket-offer/${offer[1]}`;
  // A waitlist offer or the end of a place on an event's waitlist (the text message and email link here).
  const waitlist = new RegExp(`^/${LANGUAGE}/account/event-waitlist/${ID}/?$`).exec(pathname);
  if (waitlist) return `/event-waitlist/${waitlist[1]}`;
  return null;
}
