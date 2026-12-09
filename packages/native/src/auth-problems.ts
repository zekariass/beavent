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
  switch (error.code) {
    case "STEP_UP_REQUIRED":
      return { kind: "stepUp" };
    case "UNAUTHENTICATED":
      return { kind: checkingCode ? "wrongCode" : "signedOut" };
    case "RATE_LIMITED":
      return { kind: "rateLimited" };
    case "CONFLICT":
      return { kind: "conflict" };
    case "VALIDATION_FAILED":
      return { kind: "validation" };
    case "FORBIDDEN": {
      const match = INSTANT.exec(error.detail ?? "");
      const when = match ? new Date(match[0]) : null;
      return when && !Number.isNaN(when.getTime())
        ? { kind: "held", heldUntil: when }
        : { kind: "forbidden" };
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
      return t("auth.problem.wrongCode");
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
      return t("auth.problem.rateLimited");
    case "unavailable":
      return t("auth.problem.unavailable");
    default:
      return t("error.generic");
  }
}
