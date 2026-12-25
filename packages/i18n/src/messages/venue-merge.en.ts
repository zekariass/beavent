// --- merging a duplicate shared venue in the admin console (docs/07 6.1, "Venue merge") ----------------------------
// The venue page (details, what is held there), the merge flow (pick the venue to keep, compare side by side, the
// warning, the reason and a fresh code) and the result. Staff tools: dates come from `lib/ops/format`.
export const venueMergeEn = {
  "admin.status.MERGED": "Merged",
  "admin.venue.back": "All venues",
  "admin.venue.details": "Details",
  "admin.venue.heldHere": "Held here",
  "admin.venue.events": "Events",
  "admin.venue.dates": "Dates",
  "admin.venue.upcomingDates": "Dates to come",
  "admin.venue.tickets": "Tickets issued",
  "admin.venue.next": "Next dates",
  "admin.venue.noUpcoming": "No dates to come.",
  "admin.venue.col.event": "Event",
  "admin.venue.col.date": "Date",
  "admin.venue.untitled": "Untitled event",
  "admin.venue.open": "Open",
  "admin.venueMerge.action": "Merge into another venue",
  "admin.venueMerge.actionHint":
    "For a venue that was entered twice: its events move to the venue you keep, and this one is closed for good.",
  "admin.venueMerge.title": "Merge a duplicate venue",
  "admin.venueMerge.subtitle":
    "{name} is merged away. Its events move to the venue you keep; tickets already issued keep the address they were sold with.",
  "admin.venueMerge.pickTitle": "Choose the venue to keep",
  "admin.venueMerge.search": "Name, landmark, city or address of the venue to keep",
  "admin.venueMerge.noOther": "No other active venue in this market.",
  "admin.venueMerge.noMatch": "No other active venue in this market matches.",
  "admin.venueMerge.choose": "Keep this one",
  "admin.venueMerge.chooseAnother": "Choose another venue",
  "admin.venueMerge.compareTitle": "Side by side",
  "admin.venueMerge.col.detail": "Detail",
  "admin.venueMerge.col.duplicate": "Merged away",
  "admin.venueMerge.col.kept": "Kept",
  "admin.venueMerge.row.name": "Name",
  "admin.venueMerge.row.where": "Landmark and address",
  "admin.venueMerge.row.area": "City and area",
  "admin.venueMerge.row.capacity": "Capacity",
  "admin.venueMerge.row.events": "Events and dates",
  "admin.venueMerge.row.upcoming": "Next dates",
  "admin.venueMerge.row.tickets": "Tickets issued",
  "admin.venueMerge.eventsValue": "Events {events} · dates {dates} · to come {upcoming}",
  "admin.venueMerge.backToVenue": "Back to the venue",
  "admin.venueMerge.warningTitle": "This can't be undone",
  "admin.venueMerge.warning1":
    "Every date held at {name} moves to {kept}: event pages, search and organizers show {kept}.",
  "admin.venueMerge.warning2":
    "{tickets} tickets already issued keep the address they were sold with. Calendar links follow the date.",
  "admin.venueMerge.warning3":
    "{name} is closed for good: it can't be picked, changed, restored or merged again.",
  "admin.venueMerge.stepUpWhat": "merge a venue",
  "admin.venueMerge.reason": "Why (audited)",
  "admin.venueMerge.submit": "Merge venue",
  "admin.venueMerge.failed": "The venues were not merged.",
  "admin.venueMerge.done":
    "{name} was merged into this venue: {dates} dates moved, {tickets} tickets keep their old address.",
  "admin.venueMerge.redirected": "{name} was merged into this venue, so its link opens this one.",
  "admin.venue.notFound": "There is no such venue in your markets.",
  "admin.venueMerge.alreadyMerged":
    "One of these venues was merged meanwhile. Open the venue again.",
  "admin.venueMerge.notActive":
    "One of these venues was archived or merged meanwhile. Choose again.",
  "admin.venueMerge.otherCountry": "Both venues must be in the same country.",
  "admin.venueMerge.archived": "This venue is archived. Restore it before merging it.",
} as const;
