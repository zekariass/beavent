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

  // Refund request: the amount typed is not an amount
  "refundRequest.amountInvalid": "Check the amount: use numbers only, for example 250 or 250.50.",
} as const;
