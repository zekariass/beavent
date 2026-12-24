import { createTranslator, isLanguage, parsePhone } from "@beavent/i18n";

/** The code a refused phone number carries back to the page (the rest of the failure shape is the page's own). */
export const PHONE_INVALID = "PHONE_INVALID";

export type PhoneResult =
  { ok: true; phone: string } | { ok: false; code: typeof PHONE_INVALID; message: string };

/**
 * A typed phone number as E.164, or a refusal worded in the reader's language: the pages show `message` as it is. The one
 * rule is `parsePhone` of @beavent/i18n (the phone apps use it too); nothing typed is ever cleaned up silently.
 */
export function phoneFrom(language: string, raw: string): PhoneResult {
  const checked = parsePhone(raw);
  if (checked.ok) return { ok: true, phone: checked.e164 };
  return {
    ok: false,
    code: PHONE_INVALID,
    message: createTranslator(isLanguage(language) ? language : "en")("phone.invalid"),
  };
}
