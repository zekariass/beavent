// --- vendors (web) ------------------------------------------------------------------------------------------------
// Event services on the public site and in the account (docs/11-event-vendors.md). The wording of the consumer app
// (`eventServices.*`, vendors-consumer.en.ts) is reused where it fits; these are the lines only the web needs.
export const vendorsWebEn = {
  // Page titles and descriptions for search engines and the browser tab.
  "vendorsWeb.meta.title": "Event services in {city}",
  "vendorsWeb.meta.description":
    "Caterers, florists, photographers, DJs and more for a wedding, a graduation or a company day in {city}. Ask a few vendors for a price and choose one.",
  "vendorsWeb.meta.category.title": "{category} in {city}",
  "vendorsWeb.meta.category.description":
    "Compare vendors in {city} and ask a few for a price. Prices include VAT and service.",
  "vendorsWeb.meta.vendor.description": "{name} in {where}. Ask for a price for your event.",

  // Directory and list.
  "vendorsWeb.all": "All event services",
  "vendorsWeb.how.title": "How it works",
  "vendorsWeb.how.1": "Tell us about your event and ask a few vendors for a price.",
  "vendorsWeb.how.2": "Compare the quotes. Prices include VAT and service.",
  "vendorsWeb.how.3": "Accept one and pay a deposit online. Nothing is paid before that.",
  "vendorsWeb.list.intro":
    "Vendors in {city}. Choose the date and the number of guests to see who is free.",
  "vendorsWeb.filter.label": "Filter the vendors",
  "vendorsWeb.filter.apply": "Show vendors",
  "vendorsWeb.home.title": "Plan an event",
  "vendorsWeb.home.body":
    "Food, flowers, photos and music for a wedding, a graduation or a company day. Ask a few vendors for a price, compare, and pay a deposit to book.",
  "vendorsWeb.home.all": "See all event services",

  // A vendor's page.
  "vendorsWeb.profile.worksFrom": "Works from {where}",
  "vendorsWeb.profile.free": "{name} is free on {date}.",
  "vendorsWeb.profile.noPay": "Nothing is paid until you accept a quote.",
  "vendorsWeb.profile.askTitle": "Ask {name} for a price",
  "vendorsWeb.profile.photoAlt": "Photo {n} of {total} from {name}",
  "vendorsWeb.profile.reviewsCount": "{count, plural, one {# review} other {# reviews}}",

  // The request form.
  "vendorsWeb.ask.back": "Back to {name}",
  "vendorsWeb.ask.dateHint": "Up to two years ahead.",
  "vendorsWeb.ask.error.dateFar": "Choose a day within the next two years.",
  "vendorsWeb.ask.sending": "Sending…",
  "vendorsWeb.ask.signedInAs": "Signed in as {who}",
  "vendorsWeb.ask.vendorsHeading": "Sent to",
  "vendorsWeb.ask.moreLoading": "Looking for other vendors…",

  // Account: quotes and bookings of event services.
  "vendorsWeb.account.title": "Event services",
  "vendorsWeb.account.quotes": "Quotes",
  "vendorsWeb.account.bookings": "Event bookings",
  "vendorsWeb.account.noBookings.title": "No event bookings yet",
  "vendorsWeb.account.noBookings.body": "When you accept a quote and pay the deposit, the booking shows up here.",
  "vendorsWeb.account.noBookingsPast": "No past event bookings",
  "vendorsWeb.signedOut.title": "Your quotes and event bookings live here",
  "vendorsWeb.signedOut.body":
    "Sign in to see the quotes vendors sent you and the event services you booked.",
  "vendorsWeb.back": "Event services in your account",
  "vendorsWeb.request.sentBody": "We message you as soon as a quote arrives.",
  "vendorsWeb.request.quotes": "Quotes to choose from",
  "vendorsWeb.request.others": "Other vendors",
  "vendorsWeb.request.yours": "Your request",
  "vendorsWeb.request.budget": "Budget {amount}",
  "vendorsWeb.request.vendorPage": "See the vendor's page",
  "vendorsWeb.request.addTitle": "Ask more vendors",
  "vendorsWeb.request.addSend": "{count, plural, one {Ask # more vendor} other {Ask # more vendors}}",
  "vendorsWeb.request.addDone": "{count, plural, one {Request sent to # more vendor} other {Request sent to # more vendors}}",
  "vendorsWeb.request.addFull": "This request has gone to the most vendors it can.",
  "vendorsWeb.request.accepting": "Taking you to the payment page…",
  "vendorsWeb.request.acceptNote": "You pay the deposit on the payment page. The day is held for you while you pay.",

  // A booking and its payment page.
  "vendorsWeb.booking.back": "Back to your event services",
  "vendorsWeb.booking.copyLink": "Copy the link",
  "vendorsWeb.booking.copied": "Link copied",
  "vendorsWeb.booking.reviewStars": "Your rating",
  "vendorsWeb.booking.paying": "Open the payment page to pay the deposit.",
  "vendorsWeb.booking.payDeposit": "Pay the deposit {amount}",
  "vendorsWeb.pay.checking": "Checking your payment…",
  "vendorsWeb.pay.paidTitle": "Deposit paid",
} as const;
