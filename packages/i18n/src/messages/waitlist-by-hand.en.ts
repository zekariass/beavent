// --- waitlist: the business offers a time by hand ---------------------------------------------------------------------
// The front desk picks a waiting person and offers them a free time (console waitlist page, business app waitlist
// screen). The offer itself (hold, message, answer) is the waitlist's own; these are the desk's lines.
export const waitlistByHandEn = {
  "waitlist-by-hand.offer": "Offer a time",
  "waitlist-by-hand.title": "Offer a time",
  "waitlist-by-hand.intro":
    "Choose a free time. It is held for them and they get the offer by text message, like the waitlist's own offers. Times outside what they asked for are shown too.",
  "waitlist-by-hand.for": "For {name} · {service}",
  "waitlist-by-hand.asked": "Asked for: {when}",
  "waitlist-by-hand.slotWith": "{time} with {name}",
  "waitlist-by-hand.chosen": "{day} · {time} with {name}",
  "waitlist-by-hand.chooseFirst": "Choose a time first.",
  "waitlist-by-hand.confirm": "Offer this time",
  "waitlist-by-hand.cancel": "Cancel",
  "waitlist-by-hand.close": "Close",
  "waitlist-by-hand.emptyDay": "No free times on this day.",
  "waitlist-by-hand.emptyWeek": "No free times in these seven days.",
  "waitlist-by-hand.later": "Next seven days",
  "waitlist-by-hand.earlier": "Previous seven days",
  "waitlist-by-hand.loadError": "We couldn't load the free times.",
  "waitlist-by-hand.offeredUntil": "Offered {time} · held until {until}",
  "waitlist-by-hand.done": "Offered. They have until {until} to answer.",
  "waitlist-by-hand.problem.offerOpen":
    "This person already has an offer. Wait for their answer or for it to run out.",
  "waitlist-by-hand.problem.notWaiting":
    "This person is no longer waiting: they booked, left the waitlist or their days have passed.",
} as const;
