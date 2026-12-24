// Business app and business console additions (lane "business app gaps", 24 Dec 2026): the business inbox (app and
// console bell), the waitlist and the client list in the app, and a visit that is no longer in the calendar.
export const businessAppGapsEn = {
  "business-app-gaps.inbox.intro":
    "What your business heard: bookings, requests, reviews and payouts.",
  "business-app-gaps.inbox.empty.body":
    "New bookings, quote requests, reviews and payouts for your business appear here.",
  "business-app-gaps.inbox.web": "Opens in your browser",
  "business-app-gaps.waitlist.hint": "Who is waiting for a time",
  "business-app-gaps.waitlist.heldUntil": "Held until {time}",
  "business-app-gaps.waitlist.forbidden": "Your role doesn't show the waitlist.",
  "business-app-gaps.clients.hint": "Search, add and open a client",
  "business-app-gaps.clients.lastVisit": "Last visit {date}",
  "business-app-gaps.clients.visitsCount": "{count, plural, one {# visit} other {# visits}}",
  "business-app-gaps.clients.forbidden": "Your role doesn't show clients.",
  "business-app-gaps.clients.added": "Client added",
  "business-app-gaps.clients.nameNeeded": "Write the client's name.",
  "business-app-gaps.clients.phoneHidden": "Your role doesn't show phone numbers.",
  "business-app-gaps.visit.gone":
    "This visit is no longer in the calendar. It may have been cancelled or moved.",
} as const;
