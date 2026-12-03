// Giving a ticket: how the destination is typed and what each refusal of the API is called to the person. Same rules as
// the web wallet (apps/web/src/components/events/TransferTicket.tsx), so the two say the same thing.
import { isProblem } from "@beavent/api-client";
import type { MessageKey } from "@beavent/i18n";

export type Way = "phone" | "email";

/** Ethiopian mobile numbers as people type them (09…, 07…, 9…) to E.164; other numbers keep their country code. */
export function normalizePhone(raw: string): string {
  const digits = raw.replace(/[^\d+]/g, "");
  if (/^0[79]\d{8}$/.test(digits)) return `+251${digits.slice(1)}`;
  if (/^[79]\d{8}$/.test(digits)) return `+251${digits}`;
  return digits.startsWith("+") ? digits : `+${digits}`;
}

/** What to tell the person about a refused offer: a translated message, or the API's own sentence for a rule. */
export type Refusal = { key: MessageKey } | { text: string };

export function refusalOf(problem: unknown, way: Way): Refusal {
  if (!isProblem(problem)) return { key: "events.transfer.error.generic" };
  switch (problem.code) {
    case "RATE_LIMITED":
      return { key: "events.transfer.error.rate" };
    case "CONFLICT":
      return { key: "events.transfer.error.pending" };
    case "VALIDATION_FAILED":
      return {
        key: way === "phone" ? "events.transfer.error.phone" : "events.transfer.error.email",
      };
    case "CONSTRAINT_VIOLATION": {
      const sentence = problem.detail ?? problem.title ?? "";
      if (/yourself/i.test(sentence)) return { key: "events.transfer.error.self" };
      return sentence ? { text: sentence } : { key: "events.transfer.error.generic" };
    }
    default:
      return { key: "events.transfer.error.generic" };
  }
}
