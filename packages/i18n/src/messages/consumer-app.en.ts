// Consumer app gaps (lane consumer-app): postponed events, time chips, gift cards, event map, offline notes.
export const consumerAppEn = {
  // Refund line while the time to ask for the money back after a postponement is open
  "event.refund.postponedOpen":
    "The date was moved. If you cannot come, you can ask for your money back until {time}.",

  // Add to calendar: the calendar file or Google Calendar
  "calendar.add.title": "Add to calendar",
  "calendar.add.file": "Calendar file",
  "calendar.add.file.hint": "Opens in the calendar app on your phone",
  "calendar.add.google": "Google Calendar",
  "calendar.add.declined":
    "Beavent is not allowed to open your calendar. You can allow it in Settings, or add the date with a file or a link instead.",
  "calendar.add.openSettings": "Open Settings",

  // Refund request: the amount typed is not an amount
  "refundRequest.amountInvalid": "Check the amount: use numbers only, for example 250 or 250.50.",

  // Gift cards in the app (the web page's wording is reused for the rest)
  "giftcards.buy.offline": "You are offline. Connect and try again.",
  "giftcards.buy.deliverNow": "As soon as I have paid",
  "giftcards.buy.opened.title": "Finish paying to send the card",
  "giftcards.buy.opened.body":
    "The payment page opened in your browser. Once you have paid, the gift card for {business} is sent.",
  "giftcards.buy.opened.again": "Open the payment page again",
  "giftcards.buy.opened.done": "Done",

  // My gift cards (Account): the cards the person bought or was sent
  "myGiftCards.signedOut": "Sign in to see the gift cards you bought or were sent.",
  "myGiftCards.empty.title": "No gift cards yet",
  "myGiftCards.empty.body": "A gift card you buy or are sent shows here, with what is left on it.",
  "myGiftCards.error": "The gift cards did not load.",
  "myGiftCards.usable": "To use",
  "myGiftCards.useHint":
    "At checkout, enter the code from the message you got. A card works at the business that sold it.",
  "myGiftCards.waiting": "On their way",
  "myGiftCards.ended": "Used or ended",
  "myGiftCards.sent": "Gifts you sent",
  "myGiftCards.from": "From {name}",
  "myGiftCards.noExpiry": "No end date",
  "myGiftCards.expiredOn": "Expired on {date}",
  "myGiftCards.codeEnds": "Code ending {last4}",

  // Event page: the map card
  "event.map.open": "Open {name} in your maps app",

  // Offline: the last loaded lists
  "bookings.offline.cached":
    "You're offline. These are your upcoming appointments as of {time}. Tickets still open here.",
  "saved.lastUpdated": "Last updated {time}.",
} as const;
