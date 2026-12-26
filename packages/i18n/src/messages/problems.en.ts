// What a refused request means, by the API's problem code (`problem.<CODE>`) and by its open `reason` (`problem.reason.<REASON>`).
// Shared by the web consoles and the business app; the API's own English `detail` is only a last resort (see ../problem.ts).
export const problemsEn = {
  "problem.VALIDATION_FAILED": "Check what you typed and try again.",
  "problem.UNAUTHENTICATED": "Your session has ended. Sign in again to continue.",
  "problem.FORBIDDEN": "You do not have permission to do that.",
  "problem.STEP_UP_REQUIRED": "To do this, confirm it is you with a new code.",
  "problem.NOT_FOUND": "We could not find that. It may have been removed.",
  "problem.CONFLICT": "That cannot be done as things are now. Reload the page and check.",
  "problem.SLOT_TAKEN": "That time has just been taken. Choose another time.",
  "problem.HOLD_EXPIRED": "The hold on that time has ended. Start again.",
  "problem.SOLD_OUT": "There is nothing left to sell.",
  "problem.IMMUTABLE": "That can no longer be changed.",
  "problem.CONCURRENT_UPDATE":
    "Someone else changed this at the same time. Reload the page and try again.",
  "problem.IDEMPOTENCY_IN_PROGRESS": "This is already being done. Wait a moment.",
  "problem.PRECONDITION_FAILED":
    "This has changed since you opened it. Reload the page and try again.",
  "problem.IDEMPOTENCY_KEY_REUSED": "Something went wrong. Reload the page and try again.",
  "problem.REFERENCE_NOT_FOUND":
    "Something you chose no longer exists. Reload the page and choose again.",
  "problem.CONSTRAINT_VIOLATION": "That clashes with something that already exists.",
  "problem.PATCH_TEST_REQUIRED": "This service needs a patch test before it can be booked.",
  "problem.PRECONDITION_REQUIRED": "Reload the page and try again.",
  "problem.RATE_LIMITED": "Too many attempts. Wait a few minutes and try again.",
  "problem.PAYMENT_UNAVAILABLE":
    "Payments are not available right now. Try again in a few minutes.",
  "problem.INTERNAL": "Something went wrong on our side. Please try again.",
  "problem.reason.PRE_EVENT_SALES_CAP":
    "Online sales of paid tickets are paused until you have held your first event.",
  "problem.reason.BOOKING_CANCELLED": "This booking was cancelled, so the rest is not due.",
  "problem.reason.OUTSIDE_WORKING_HOURS":
    "That time is outside opening hours or this person's working hours.",
} as const;
