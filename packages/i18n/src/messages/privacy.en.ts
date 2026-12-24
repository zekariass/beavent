// --- your data (B6) -----------------------------------------------------------------------------------------------
// "Your data" in the account area of the consumer app and the website: download a copy, pause the account, delete it
// (docs/security/data-protection.md). Keys start with `yourData.`; the admin console's list of requests uses
// `admin.privacy.`. Dates are formatted by the caller.
export const privacyEn = {
  "yourData.title": "Your data",
  "yourData.row": "Your data",
  "yourData.row.subtitle": "Download, pause or delete your account",
  "yourData.row.web": "Download, pause or delete your account. Opens the website.",
  "yourData.intro":
    "Download a copy of what Beavent keeps about you, pause your account, or delete it.",
  "yourData.signedOut": "Sign in to download your data, pause your account or delete it.",
  "yourData.error": "We couldn't load this page.",
  "yourData.offline": "You're offline. Connect to see and change this.",

  // Download.
  "yourData.export.title": "Download your data",
  "yourData.export.body":
    "One file with your profile, bookings, tickets, payments and refunds, reviews, saved places and messages. It takes a few minutes; we tell you when it's ready.",
  "yourData.export.ask": "Ask for a copy",
  "yourData.export.askAgain": "Ask for a new copy",
  "yourData.export.queued": "We're making your file. We'll tell you when it's ready.",
  "yourData.export.ready": "Your file is ready. You can download it until {date}.",
  "yourData.export.download": "Download",
  "yourData.export.downloadHint":
    "A ZIP file with a page you can read and a file other apps can use.",
  "yourData.export.started": "Your download has started.",
  "yourData.export.failed":
    "We couldn't make your file. Our team has been told and will try again.",
  "yourData.export.expired": "Your last file has expired. Ask for a new copy if you need one.",
  "yourData.export.limit": "You can ask for a new copy from {date}.",
  "yourData.export.refresh": "Check again",
  "yourData.export.notReady": "This file isn't ready yet.",
  "yourData.export.stepUpWhy": "To keep your data safe, we send you a code before you download it.",
  "yourData.export.error": "That didn't work. Please try again.",

  // Pause.
  "yourData.pause.title": "Pause your account",
  "yourData.pause.body":
    "Your name is hidden on your reviews and marketing messages stop. You still get messages about your bookings and tickets, and you can still book.",
  "yourData.pause.action": "Pause account",
  "yourData.pause.on": "Your account is paused since {date}.",
  "yourData.pause.resume": "Resume",
  "yourData.pause.byDeletion":
    "Your account was paused when you asked to delete it. You can resume it while you wait.",
  "yourData.pause.error": "That didn't work. Please try again.",

  // Delete.
  "yourData.delete.title": "Delete your account",
  "yourData.delete.body":
    "We wait {days, plural, one {# day} other {# days}} before deleting, so you can change your mind. Then we remove your name, phone number, email, saved places, follows and messages, and sign you out everywhere.",
  "yourData.delete.keeps":
    "We keep payment, refund, invoice and tax records, and your past bookings and tickets, without your name, because the law requires it. Your reviews stay, shown without your name. A business may keep its own client card of you; ask the business if you want it removed.",
  "yourData.delete.action": "Delete my account",
  "yourData.delete.confirmTitle": "Delete your account?",
  "yourData.delete.confirmBody":
    "Your account will be deleted in {days, plural, one {# day} other {# days}}. Until then it is paused. You can keep it by signing in and choosing Keep my account.",
  "yourData.delete.confirm": "Delete my account",
  "yourData.delete.notNow": "Not now",
  "yourData.delete.stepUpWhy": "Deleting your account needs a fresh code, so only you can do it.",
  "yourData.delete.blockedTitle": "You can't delete your account yet",
  "yourData.delete.blockedBody": "Finish or cancel these first:",
  "yourData.delete.scheduled": "Your account will be deleted on {date}. Until then it is paused.",
  "yourData.delete.keep": "Keep my account",
  "yourData.delete.cancelled": "You kept your account. It stays as it was.",
  "yourData.delete.postponed":
    "We couldn't delete your account yet because something is still open. We'll look again on {date}.",
  "yourData.delete.inProgress": "Your account is being deleted. You'll be signed out soon.",
  "yourData.delete.error": "That didn't work. Please try again.",

  // What stops a deletion (one line each).
  "yourData.blocker.UPCOMING_BOOKING":
    "{count, plural, one {An upcoming booking} other {# upcoming bookings}}. Go or cancel first.",
  "yourData.blocker.UPCOMING_TICKET":
    "{count, plural, one {A ticket} other {# tickets}} for an event that hasn't happened yet.",
  "yourData.blocker.UNSETTLED_REFUND":
    "{count, plural, one {A refund} other {# refunds}} still being handled.",
  "yourData.blocker.OPEN_VENDOR_BOOKING":
    "{count, plural, one {A vendor booking} other {# vendor bookings}} not yet completed.",
  "yourData.blocker.GIFT_CARD_BALANCE":
    "{count, plural, one {A gift card with money left. Use it first.} other {# gift cards with money left. Use them first.}}",
  "yourData.blocker.ACCOUNT_CREDIT":
    "Credit left with {count, plural, one {a business} other {# businesses}}. Use it first.",
  "yourData.blocker.SOLE_OWNER":
    "You are the only owner of {names}. Add another owner or close the business first.",
  "yourData.blocker.STAFF_ROLE":
    "You have a Beavent staff role. Ask a staff administrator to remove it first.",
  "yourData.blocker.other": "Something is still open on your account.",

  // The fresh code (website).
  "yourData.code.send": "Send code",
  "yourData.code.sentTo": "We sent a code to {destination}.",
  "yourData.code.label": "Code",
  "yourData.code.confirm": "Confirm",
  "yourData.code.wrong": "That code didn't work. Check it or send a new one.",
  "yourData.code.noContact":
    "Your account has no verified phone number or email to send a code to.",
  "yourData.code.sendError": "We couldn't send a code. Please try again in a minute.",
  "yourData.code.cancel": "Cancel",

  // Admin console: privacy requests.
  "admin.privacy.nav": "Privacy requests",
  "admin.privacy.title": "Privacy requests",
  "admin.privacy.intro":
    "Downloads and account deletions people asked for. Contact details are masked; each look is recorded.",
  "admin.privacy.filter.kind": "Kind",
  "admin.privacy.filter.status": "Status",
  "admin.privacy.filter.all": "All",
  "admin.privacy.filter.apply": "Show",
  "admin.privacy.kind.ACCESS": "Download",
  "admin.privacy.kind.ERASURE": "Deletion",
  "admin.privacy.status.RECEIVED": "Waiting",
  "admin.privacy.status.VERIFYING": "Checking",
  "admin.privacy.status.IN_PROGRESS": "In progress",
  "admin.privacy.status.COMPLETED": "Done",
  "admin.privacy.status.REJECTED": "Not made",
  "admin.privacy.status.SCHEDULED": "In grace period",
  "admin.privacy.status.POSTPONED": "Postponed",
  "admin.privacy.status.CANCELLED": "Cancelled",
  "admin.privacy.status.FAILED": "Failed",
  "admin.privacy.status.EXPIRED": "Expired",
  "admin.privacy.col.person": "Person",
  "admin.privacy.col.kind": "Kind",
  "admin.privacy.col.status": "Status",
  "admin.privacy.col.requested": "Asked",
  "admin.privacy.col.due": "Due",
  "admin.privacy.col.attempts": "Tries",
  "admin.privacy.col.problem": "Problem",
  "admin.privacy.erased": "Account deleted",
  "admin.privacy.blockers": "Still open: {list}",
  "admin.privacy.empty": "No requests match.",
  "admin.privacy.more": "Show more",
  "admin.privacy.retry": "Try again",
  "admin.privacy.retryTitle": "Try this request again?",
  "admin.privacy.retryBody":
    "It goes back in the queue and is tried again within a few minutes. The reason is kept in the audit log.",
  "admin.privacy.reason": "Reason",
  "admin.privacy.reasonHint": "At least 5 characters; kept in the audit log.",
  "admin.privacy.retried": "Queued again.",
  "admin.privacy.error": "That did not work. Please try again.",
  "admin.privacy.forbidden": "Your staff role does not allow seeing privacy requests.",
  "admin.privacy.loadError": "Privacy requests could not be loaded.",
} as const;
