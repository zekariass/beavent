import type { MessageKey, Translate } from "./index.ts";

/** The parts of the API's problem answer a screen reads (a structural type: this package does not depend on the API client). */
interface ProblemShape {
  code: string;
  status?: number;
  reason?: string;
  detail?: string;
  title?: string;
}

const isProblemShape = (value: unknown): value is ProblemShape =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as { code?: unknown }).code === "string";

/** The `reason` values (an open set) that have their own sentence. */
const REASON_KEYS: Readonly<Record<string, MessageKey>> = {
  PRE_EVENT_SALES_CAP: "problem.reason.PRE_EVENT_SALES_CAP",
  BOOKING_CANCELLED: "problem.reason.BOOKING_CANCELLED",
  OUTSIDE_WORKING_HOURS: "problem.reason.OUTSIDE_WORKING_HOURS",
  WRONG_CODE_LIMIT: "auth.problem.tooManyTries",
  TOO_MANY_REQUESTS_DESTINATION: "auth.problem.rateLimitedWait",
  TOO_MANY_REQUESTS_IP: "auth.problem.rateLimitedWait",
  DAILY_CEILING: "auth.problem.rateLimitedDaily",
  FOREIGN_PREFIX_CEILING: "auth.problem.rateLimitedDaily",
  STEP_UP_HOLD: "auth.problem.heldNoTime",
  WAITLIST_OFFER_OPEN: "waitlist-by-hand.problem.offerOpen",
  WAITLIST_NOT_WAITING: "waitlist-by-hand.problem.notWaiting",
};

const CODE_KEYS: Readonly<Record<string, MessageKey>> = {
  VALIDATION_FAILED: "problem.VALIDATION_FAILED",
  UNAUTHENTICATED: "problem.UNAUTHENTICATED",
  FORBIDDEN: "problem.FORBIDDEN",
  STEP_UP_REQUIRED: "problem.STEP_UP_REQUIRED",
  NOT_FOUND: "problem.NOT_FOUND",
  CONFLICT: "problem.CONFLICT",
  SLOT_TAKEN: "problem.SLOT_TAKEN",
  HOLD_EXPIRED: "problem.HOLD_EXPIRED",
  SOLD_OUT: "problem.SOLD_OUT",
  IMMUTABLE: "problem.IMMUTABLE",
  CONCURRENT_UPDATE: "problem.CONCURRENT_UPDATE",
  IDEMPOTENCY_IN_PROGRESS: "problem.IDEMPOTENCY_IN_PROGRESS",
  PRECONDITION_FAILED: "problem.PRECONDITION_FAILED",
  IDEMPOTENCY_KEY_REUSED: "problem.IDEMPOTENCY_KEY_REUSED",
  REFERENCE_NOT_FOUND: "problem.REFERENCE_NOT_FOUND",
  CONSTRAINT_VIOLATION: "problem.CONSTRAINT_VIOLATION",
  PATCH_TEST_REQUIRED: "problem.PATCH_TEST_REQUIRED",
  PRECONDITION_REQUIRED: "problem.PRECONDITION_REQUIRED",
  RATE_LIMITED: "problem.RATE_LIMITED",
  PAYMENT_UNAVAILABLE: "problem.PAYMENT_UNAVAILABLE",
  INTERNAL: "problem.INTERNAL",
};

/** Codes whose English `detail` names the thing that clashed or was wrong; shown to people reading English only. */
const SPECIFIC_CODES = new Set(["VALIDATION_FAILED", "CONFLICT", "CONSTRAINT_VIOLATION"]);

/**
 * The sentence for a refused request, in the reader's language: from the answer's `reason`, else its `code`. The API's
 * `detail` is English server text, so it is only a last resort: for a code this build does not know, and, for people reading
 * English, for the three codes whose detail says what clashed. `fallback` (default "Something went wrong") is for an answer
 * that is not a problem at all, such as a lost connection.
 */
export function problemMessage(
  error: unknown,
  t: Translate,
  options: { language?: string; fallback?: string } = {},
): string {
  const fallback = options.fallback ?? t("error.generic");
  if (!isProblemShape(error)) return fallback;
  const english = options.language === "en";
  const detail = error.detail?.trim();
  const specific = english && detail && detail.length <= 240 && SPECIFIC_CODES.has(error.code);
  if (error.reason && REASON_KEYS[error.reason]) return t(REASON_KEYS[error.reason]!);
  if (specific) return detail;
  const key = CODE_KEYS[error.code];
  if (key) return t(key);
  if (english && detail) return detail;
  return (error.status ?? 0) >= 500 ? t("problem.INTERNAL") : fallback;
}
