// --- event waitlist and "remind me" (B7) ---------------------------------------------------------------------------
// The waitlist of a sold-out ticket type (frame M-EV-03), "Remind me" before sales open (M-EV-04), the person's
// waitlist places and offers (account and bookings), and the organizer's waitlist panel in the console. The wording
// of the appointment waitlist (`waitlist.*`) is reused where it fits; these are the lines only events need.
export const eventWaitlistEn = {
  // Event page: sold out (M-EV-03).
  "event-waitlist.soldOut.body":
    "All tickets for this date are sold out. Join the waitlist: if tickets come back, we hold them for you and tell you.",
  "event-waitlist.join": "Join the waitlist",
  "event-waitlist.onIt": "You're on the waitlist · number {position}",
  "event-waitlist.onItPlain": "You're on the waitlist",
  "event-waitlist.view": "View waitlist",

  // Joining.
  "event-waitlist.join.title": "Join the waitlist",
  "event-waitlist.join.intro":
    "If tickets come back, the people waiting are offered them in the order they joined. We hold yours for a short time and tell you.",
  "event-waitlist.join.ticket": "Ticket",
  "event-waitlist.join.quantity": "How many tickets",
  "event-waitlist.join.consent":
    "Tell me by text message, email or app notification when tickets come back",
  "event-waitlist.join.consentRequired": "Tick the box so we can tell you when tickets come back.",
  "event-waitlist.join.submit": "Join the waitlist",
  "event-waitlist.join.signIn": "Sign in with your phone to join the waitlist.",
  "event-waitlist.joined.title": "You're on the waitlist",
  "event-waitlist.joined.body":
    "You're number {position} in line for {ticket}. We'll tell you if tickets come back.",

  // A place on the waitlist and its offer.
  "event-waitlist.section": "Event waitlists",
  "event-waitlist.title": "Waitlist",
  "event-waitlist.wanted": "{count, plural, one {# ticket} other {# tickets}} · {ticket}",
  "event-waitlist.position": "Number {position} in line",
  "event-waitlist.status.WAITING": "Waiting for tickets",
  "event-waitlist.status.OFFERED": "Tickets are held for you",
  "event-waitlist.status.CONVERTED": "You bought tickets from the waitlist.",
  "event-waitlist.status.EXPIRED": "This waitlist place has ended.",
  "event-waitlist.status.CANCELLED": "You left the waitlist.",
  "event-waitlist.closed.WAITLIST_CLOSED": "The organizer closed the waitlist.",
  "event-waitlist.closed.OFFER_EXPIRED": "The offer ran out and went to the next person.",
  "event-waitlist.closed.SALES_ENDED": "Ticket sales for this date ended.",
  "event-waitlist.offer.title": "Tickets came back for you",
  "event-waitlist.offer.body":
    "{count, plural, one {# ticket is} other {# tickets are}} held for you. Buy before the time runs out, or let them go to the next person.",
  "event-waitlist.offer.heldFor": "Held for you: {time} left",
  "event-waitlist.offer.heldUntil": "Held until {time}",
  "event-waitlist.offer.buy": "Buy tickets",
  "event-waitlist.offer.letGo": "Let them go",
  "event-waitlist.offer.expired":
    "This offer ran out and went to the next person. You can join the waitlist again.",
  "event-waitlist.joinAgain": "Join again",
  "event-waitlist.leave": "Leave the waitlist",
  "event-waitlist.leaveTitle": "Leave the waitlist?",
  "event-waitlist.leaveBody": "You lose your place in line. You can join again, at the end.",
  "event-waitlist.leaveOfferBody": "The tickets held for you go to the next person.",
  "event-waitlist.stay": "Stay on the waitlist",
  "event-waitlist.left": "You left the waitlist.",
  "event-waitlist.gone": "We couldn't find this waitlist place.",
  "event-waitlist.signedOut": "Sign in to see your waitlist.",
  "event-waitlist.seeEvent": "See the event",
  "event-waitlist.checkout.fromOffer":
    "From your waitlist offer: up to {count, plural, one {# ticket} other {# tickets}}, held until {time}.",
  "event-waitlist.checkout.expired":
    "Your waitlist offer ran out, so these tickets are no longer held for you.",

  // Not on sale yet (M-EV-04): "Remind me".
  "event-waitlist.remind": "Remind me",
  "event-waitlist.remind.body": "Come back then to choose your tickets, or we can remind you.",
  "event-waitlist.reminded": "We'll remind you when tickets go on sale.",
  "event-waitlist.remind.cancel": "Cancel reminder",
  "event-waitlist.remind.cancelled": "Reminder cancelled.",
  "event-waitlist.remind.signIn": "Sign in with your phone so we can remind you.",
  "event-waitlist.reminders.section": "Reminders",
  "event-waitlist.reminders.item": "We'll tell you when tickets go on sale",

  // The organizer's console.
  "event-waitlist.console.title": "Waitlist",
  "event-waitlist.console.off":
    "The waitlist is off. Turn it on in Settings so people can wait for sold-out tickets.",
  "event-waitlist.console.intro":
    "When tickets come back, people waiting are offered them in the order they joined, and they are held for {minutes} minutes.",
  "event-waitlist.console.empty": "Nobody is waiting.",
  "event-waitlist.console.date": "Date",
  "event-waitlist.console.ticket": "Ticket",
  "event-waitlist.console.people": "People waiting",
  "event-waitlist.console.tickets": "Tickets wanted",
  "event-waitlist.console.held": "Held in offers",
  "event-waitlist.console.offers": "Open offers",
  "event-waitlist.console.noOffers": "No tickets are held for anyone right now.",
  "event-waitlist.console.offerRow":
    "{count, plural, one {# ticket} other {# tickets}} held until {time}",
  "event-waitlist.console.reminders":
    "{count, plural, =0 {Nobody asked to be told when sales open.} one {# person asked to be told when sales open.} other {# people asked to be told when sales open.}}",
  "event-waitlist.console.converted":
    "{count, plural, =0 {No orders from the waitlist yet.} one {# order from the waitlist.} other {# orders from the waitlist.}}",
  "event-waitlist.console.offRule":
    "Turning it off ends the places of everyone still waiting and tells them. Tickets already held for someone stay held until they buy them or the time runs out.",

  "event-waitlist.someSoldOut":
    "Some tickets are sold out. Join the waitlist: if they come back, we hold them for you and tell you.",
  // The website (keys the web pages add go above this line).

  // The consumer app (keys the app screens add go below this line).
} as const;
