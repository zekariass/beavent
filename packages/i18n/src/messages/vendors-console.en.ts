// --- vendors (web console) ----------------------------------------------------------------------------------------
// The event-services pages of the business console (docs/11-event-vendors.md, lane "vendors web console", 24 Dec 2026).
// The wording of the Business app (`vendorConsole.*`, vendors-business.en.ts) is reused where it fits; these are the
// lines only the web console needs. Prefix `vendorsConsole.`.
export const vendorsConsoleEn = {
  "vendorsConsole.nav.overview": "Overview",
  "vendorsConsole.hub.subtitle":
    "Answer customers who ask for a price, keep track of your bookings and the days you are free.",
  "vendorsConsole.hub.replyToday":
    "{count, plural, one {# to answer today} other {# to answer today}}",
  "vendorsConsole.hub.newRequests": "{count, plural, one {# new request} other {# new requests}}",
  "vendorsConsole.hub.upcoming":
    "{count, plural, one {# upcoming booking} other {# upcoming bookings}}",
  "vendorsConsole.hub.upcomingMore": "{count}+ upcoming bookings",
  "vendorsConsole.hub.setUp": "Set up event services",
  "vendorsConsole.hub.openListing": "See what is needed to be listed.",

  // Quote requests.
  "vendorsConsole.requests.older": "Older requests",
  "vendorsConsole.requests.newest": "Back to the newest",
  "vendorsConsole.requests.endOfList": "There are no more requests.",
  "vendorsConsole.request.notFound":
    "This request was not found. It may belong to another business.",
  "vendorsConsole.quote.amounts": "What it comes to",
  "vendorsConsole.quote.restDueRow": "The rest, paid to you by",
  "vendorsConsole.quote.freeCancelRow": "Free cancellation until",

  // Bookings.
  "vendorsConsole.bookings.more": "Later bookings",
  "vendorsConsole.bookings.first": "Back to the first",
  "vendorsConsole.booking.notFound":
    "This booking was not found. It may belong to another business.",

  // Availability.
  "vendorsConsole.availability.listTitle": "Days with bookings or closed",

  // Profile and packages.
  "vendorsConsole.profile.subtitle": "What customers see of you, your settings and your packages.",
  "vendorsConsole.profile.pageTitle": "Your page on Beavent",
  "vendorsConsole.profile.pageHint":
    "Customers find you once these are done and Beavent has listed your business.",
  "vendorsConsole.profile.step.settings": "Your settings are saved",
  "vendorsConsole.profile.step.package": "At least one package is on your page",
  "vendorsConsole.profile.step.cover": "A cover picture",
  "vendorsConsole.profile.step.about": "A description of your business",
  "vendorsConsole.profile.step.listed": "Your business is listed on Beavent",
  "vendorsConsole.profile.open": "Open",
  "vendorsConsole.profile.change": "Change",
  "vendorsConsole.profile.photos":
    "{count, plural, =0 {No pictures from past events yet.} one {# picture from past events.} other {# pictures from past events.}}",
  "vendorsConsole.profile.pictures": "Cover and pictures",
  "vendorsConsole.profile.settings": "Settings",
  "vendorsConsole.profile.pickCategory": "Choose what you offer: from one to six kinds.",
  "vendorsConsole.profile.pickLocation": "Choose where you work from.",
  "vendorsConsole.packages.empty": "No packages yet. Add one so customers can see your prices.",
  "vendorsConsole.packages.nameNeeded": "Give the package a name, in Amharic or English.",
  "vendorsConsole.packages.priceNeeded": "Enter the price, for example 650 or 9,500.50.",
  "vendorsConsole.packages.preview": "Customers see {price} {unit}, all in.",
  "vendorsConsole.packages.previewEmpty": "Enter a price to see how customers will read it.",
  "vendorsConsole.packages.notFound": "This package was not found.",
  "vendorsConsole.pictures.title": "Cover and pictures",
  "vendorsConsole.pictures.intro":
    "The pictures on your page. Describe each one in Amharic and English for people who cannot see it.",
} as const;
