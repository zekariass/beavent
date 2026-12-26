// Public site and account gaps on the web (lane web-public): error pages, reschedule wording, event page, reviews,
// postponed events, security. Keys the apps already have are reused, not repeated here.
export const webPublicEn = {
  // Error pages
  "site.error.title": "This page did not load",
  "site.error.body": "Check your connection and try again. Nothing was lost.",
  "site.error.home": "Back to the home page",

  // Reschedule refused, cancel still allowed (QA 10)
  "appointment.callToReschedule":
    "Rescheduling this close to the visit needs a call. You can still cancel.",

  // Event page: organizer, description, map
  "event.organizer.pastEvents": "{count, plural, =1 {# past event} other {# past events}}",
  "event.tickets.loadError": "We couldn't load the tickets. Check your connection and try again.",
  "mobile.stepUp.wait": "A code was sent to you a moment ago. A new one goes out in {time}.",
  "event.readMore": "Read more",
  "event.readLess": "Show less",
  "event.map.label": "Map of {place}",
  "map.zoomIn": "Zoom in",
  "map.zoomOut": "Zoom out",
  "map.gestureWindows": "Use Ctrl + scroll to zoom the map",
  "map.gestureMac": "Use \u2318 + scroll to zoom the map",
  "map.gestureMobile": "Use two fingers to move the map",

  // Postponed or cancelled events, for a ticket holder on the web
  "web.event.cancelledFree": "Your tickets were cancelled.",
  "web.event.kept": "Your tickets stay valid for the new date.",
  "web.event.keepOrRefund": "Keep my tickets or ask for a refund",
  "web.order.refunded":
    "The money for this order was sent back the way you paid. It can take a few days to show.",
  "web.order.voided.title": "This order was cancelled with the event",
  "web.order.voided.body": "The tickets no longer work.",

  // Add to calendar
  "web.calendar.file": "Calendar file (.ics)",
  "web.calendar.google": "Google Calendar",

  // Following
  "following.events.title": "Coming up from organizers you follow",
  "following.events.empty": "Nothing is coming up yet from the organizers you follow.",
  "following.list.title": "Businesses you follow",
} as const;
