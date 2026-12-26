import { isProblem } from "@beavent/api-client";
import { defaultDisplayPreferences, formatDualDate, formatDualTime } from "@beavent/calendar";
import type { Language, Translate } from "@beavent/i18n";
import { calendarLanguage } from "@beavent/venue";

// What a refused sign-in, step-up or contact-change request means, from the API's problem answer. The same reading as
// the phone apps' (`@beavent/native` `auth-problems.ts`): kept here because that package is React Native code.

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
  reason?: string;
  /** With `rateLimited`: the limit is for the whole day. */
  daily?: boolean;
  /**
   * With `rateLimited` because a code was sent to this destination a moment ago (reason `TOO_MANY_REQUESTS_DESTINATION`):
   * how many seconds are left of the resend delay (older API versions answered with the whole delay: a ceiling, not an exact time).
   */
  retryAfterSeconds?: number;
  /** With `wrongCode`: the code has no tries left. */
  exhausted?: boolean;
}

const DAILY_REASONS = ["DAILY_CEILING", "FOREIGN_PREFIX_CEILING"];
const WAIT_REASONS = ["TOO_MANY_REQUESTS_DESTINATION", "TOO_MANY_REQUESTS_IP"];
const INSTANT = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/;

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

function holdInstant(error: { detail?: string }): Date | null {
  const own = (error as { holdUntil?: unknown }).holdUntil;
  for (const text of [typeof own === "string" ? own : "", INSTANT.exec(error.detail ?? "")?.[0]]) {
    const when = text ? new Date(text) : null;
    if (when && !Number.isNaN(when.getTime())) return when;
  }
  return null;
}

/** `401` means "wrong, used or expired code" while a code is being checked (`checkingCode`), otherwise the session ended. */
export function classifyAuthProblem(error: unknown, checkingCode = false): AuthProblem {
  if (!isProblem(error)) return { kind: "generic" };
  if (error.status >= 500) return { kind: "unavailable" };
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

/** An instant as "9 Tahsas, 3:30 PM" in the reader's calendar and clock (the first form of each). */
function whenText(instant: Date, language: Language): string {
  const prefs = defaultDisplayPreferences(calendarLanguage(language));
  return `${formatDualDate(instant, prefs).primary}, ${formatDualTime(instant, prefs).primary}`;
}

/** The translated sentence for a refused request. `subject` words the "already belongs to another account" answer. */
export function authProblemText(
  error: unknown,
  t: Translate,
  language: Language,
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
        ? t("auth.problem.held", { when: whenText(problem.heldUntil, language) })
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

export type EmailCheck = "ok" | "plus" | "invalid";

/** A plain ASCII address with one `@`, no `+tag` (one inbox must not sit on two accounts). The server decides in the end. */
export function checkEmail(raw: string): EmailCheck {
  const value = raw.trim();
  if (value.length === 0 || value.length > 254 || !/^[\x21-\x7e]+$/.test(value)) return "invalid";
  const at = value.indexOf("@");
  if (at < 1 || at !== value.lastIndexOf("@")) return "invalid";
  const local = value.slice(0, at);
  const domain = value.slice(at + 1);
  if (local.includes("+")) return "plus";
  return /^[^.\s][^\s]*\.[^.\s]+$/.test(domain) && !domain.includes("..") ? "ok" : "invalid";
}
