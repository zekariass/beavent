import { isProblem } from "@beavent/api-client";
import { formatDualDate, formatDualTime, type DisplayPreferences } from "@beavent/calendar";
import type { Translate } from "@beavent/i18n";

/** What a refused sign-in, step-up or contact-change request means, from the API's problem answer. */
export type AuthProblemKind =
  | "wrongCode"
  | "signedOut"
  | "stepUp"
  | "held"
  | "forbidden"
  | "conflict"
  | "validation"
  | "rateLimited"
  | "unavailable"
  | "generic";

export interface AuthProblem {
  kind: AuthProblemKind;
  /** With `held`: when sensitive actions are allowed again, when the answer says so. */
  heldUntil?: Date;
  /** The answer's machine-readable `reason` (an open set), when it has one. */
  reason?: string;
  /** With `rateLimited`: the limit is for the whole day (not "wait a moment"), when the answer says which. */
  daily?: boolean;
  /**
   * With `rateLimited` because a code was sent to this destination a moment ago (reason `TOO_MANY_REQUESTS_DESTINATION`):
   * how many seconds are left of the resend delay (older API versions answered with the whole delay: a ceiling, not an exact time).
   */
  retryAfterSeconds?: number;
  /** With `wrongCode`: the code has no tries left, when the answer says so. */
  exhausted?: boolean;
}

const DAILY_REASONS = ["DAILY_CEILING", "FOREIGN_PREFIX_CEILING"];
const WAIT_REASONS = ["TOO_MANY_REQUESTS_DESTINATION", "TOO_MANY_REQUESTS_IP"];

/** The seconds to wait before a new code, when the answer is the resend delay and says how long. */
function waitSeconds(error: object, reason: string | undefined): { retryAfterSeconds?: number } {
  const seconds = (error as { retryAfterSeconds?: unknown }).retryAfterSeconds;
  return reason === "TOO_MANY_REQUESTS_DESTINATION" &&
    typeof seconds === "number" &&
    seconds > 0 &&
    seconds <= 300
    ? { retryAfterSeconds: Math.ceil(seconds) }
    : {};
}

/** A valid instant from the answer's own `holdUntil` member, else the one worded in `detail` (older servers). */
function holdInstant(error: { detail?: string }): Date | null {
  const own = (error as { holdUntil?: unknown }).holdUntil;
  for (const text of [typeof own === "string" ? own : "", INSTANT.exec(error.detail ?? "")?.[0]]) {
    const when = text ? new Date(text) : null;
    if (when && !Number.isNaN(when.getTime())) return when;
  }
  return null;
}

const INSTANT = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/;

/**
 * Reads the problem+json of the identity endpoints (`/v1/auth/*`, `/v1/me/phone-change`, `/v1/me/email-change`).
 * `401` means "wrong, used or expired code" while a code is being checked (`checkingCode`), otherwise the session ended.
 * A `403` carrying a time is the 24-hour hold after a phone number or email change (the API words it with "after <time>").
 */
export function classifyAuthProblem(error: unknown, checkingCode = false): AuthProblem {
  if (!isProblem(error)) return { kind: "generic" };
  if (error.status >= 500) return { kind: "unavailable" };
  // The answer's `reason` is an open set: a value this app does not know falls back to the code's own wording.
  const reason = typeof error.reason === "string" ? error.reason : undefined;
  switch (error.code) {
    case "STEP_UP_REQUIRED":
      return { kind: "stepUp" };
    case "UNAUTHENTICATED":
      return checkingCode
        ? { kind: "wrongCode", reason, exhausted: reason === "WRONG_CODE_LIMIT" }
        : { kind: "signedOut" };
    case "RATE_LIMITED":
      return {
        kind: "rateLimited",
        reason,
        ...(reason && DAILY_REASONS.includes(reason) ? { daily: true } : {}),
        ...waitSeconds(error, reason),
      };
    case "CONFLICT":
      return { kind: "conflict" };
    case "VALIDATION_FAILED":
      return { kind: "validation" };
    case "FORBIDDEN": {
      const when = holdInstant(error);
      return when ? { kind: "held", heldUntil: when, reason } : { kind: "forbidden" };
    }
    default:
      return { kind: "generic" };
  }
}

/** An instant as "9 Tahsas, 3:30 PM" in the person's calendar and time convention (the first, preferred, form of each). */
export function whenText(instant: Date | string, display: DisplayPreferences): string {
  return `${formatDualDate(instant, display).primary}, ${formatDualTime(instant, display).primary}`;
}

/**
 * The translated sentence for a refused request. `subject` words the "already belongs to another account" answer
 * (`409`); `checkingCode` is for the call that checks a code (see {@link classifyAuthProblem}).
 */
export function authProblemText(
  error: unknown,
  t: Translate,
  display: DisplayPreferences,
  options: { subject?: "phone" | "email"; checkingCode?: boolean } = {},
): string {
  const problem = classifyAuthProblem(error, options.checkingCode);
  switch (problem.kind) {
    case "wrongCode":
      return problem.exhausted ? t("auth.problem.tooManyTries") : t("auth.problem.wrongCode");
    case "signedOut":
      return t("auth.problem.signedOut");
    case "held":
      return problem.heldUntil
        ? t("auth.problem.held", { when: whenText(problem.heldUntil, display) })
        : t("auth.problem.heldNoTime");
    case "forbidden":
      return t("auth.problem.forbidden");
    case "conflict":
      return options.subject === "email"
        ? t("auth.problem.emailTaken")
        : options.subject === "phone"
          ? t("auth.problem.phoneTaken")
          : t("error.generic");
    case "validation":
      return t("auth.problem.validation");
    case "rateLimited":
      // A known reason gets its own sentence; an unknown or missing one keeps the combined sentence.
      if (problem.daily) return t("auth.problem.rateLimitedDaily");
      if (problem.reason && WAIT_REASONS.includes(problem.reason)) {
        return t("auth.problem.rateLimitedWait");
      }
      return t("auth.problem.rateLimited");
    case "unavailable":
      return t("auth.problem.unavailable");
    default:
      return t("error.generic");
  }
}
