// Gift cards in the app: the purchase request and the words for what the API refuses. Pure, so it runs in unit tests.
import { isProblem } from "@beavent/api-client";
import type { MessageKey } from "@beavent/i18n";

/** A calendar day in the venue's zone is sent that morning, nine o'clock in Addis Ababa (the web does the same). */
const SEND_HOUR = "T09:00:00+03:00";

/** The body of `POST /v1/me/gift-cards/purchases`: optional parts only when filled in. */
export function purchaseBody(input: {
  locationId: string;
  amountMinor: number;
  name: string;
  /** The recipient's phone as `+2519…`, already checked. */
  phoneE164: string | undefined;
  message: string;
  /** `YYYY-MM-DD`, or none to send as soon as it is paid. */
  sendOn: string | undefined;
}) {
  return {
    locationId: input.locationId,
    amountMinor: input.amountMinor,
    ...(input.name.trim() ? { recipientName: input.name.trim() } : {}),
    ...(input.phoneE164 ? { recipientPhone: input.phoneE164 } : {}),
    ...(input.message.trim() ? { message: input.message.trim() } : {}),
    ...(input.sendOn ? { deliverAt: new Date(`${input.sendOn}${SEND_HOUR}`).toISOString() } : {}),
  };
}

/**
 * What a refused purchase says when the page has its own words: a wrong amount or number, a business that does not sell
 * cards. `null` for anything else: the caller then uses `problemMessage` (the sentence of the problem's code).
 */
export function giftCardProblem(error: unknown): MessageKey | null {
  if (isProblem(error)) {
    if (error.code === "VALIDATION_FAILED" || error.status === 400) return "giftcards.buy.invalid";
    if (error.status === 409) return "giftcards.buy.unavailable";
  }
  return null;
}

/** What a gift card or credit that did not work says: the card is never described (unknown, spent, expired or another business's read the same). */
export function tenderProblem(error: unknown): MessageKey {
  return isProblem(error) && error.status === 409 ? "giftcards.use.busy" : "giftcards.use.failed";
}
