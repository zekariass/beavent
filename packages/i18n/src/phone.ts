// One place that decides what a typed phone number is, for the web platform and both phone apps (they all depend on
// @beavent/i18n; @beavent/native is for React Native only and the web does not use it). Pure TypeScript, no I/O.
//
// What people may type: digits, spaces, hyphens, dots and parentheses between them, and one "+" at the very start. An
// Ethiopian mobile number may be written 09…, 07…, 9…, 7…, 2519…, 2517…, +2519… or +2517…; any number with a "+" and
// a country code is kept as E.164 (the API's own rule), and a number from another country needs that "+". Anything else ("=251…", letters, other symbols, a "+" in the middle) is
// refused, never silently cleaned up: the person is told, so a typo cannot become somebody else's number.

export type PhoneCheck =
  { ok: true; e164: string } | { ok: false; reason: "empty" | "characters" | "format" };

/** What the person may type besides digits. */
const SEPARATORS = /[\s().-]/g;

/** International E.164: "+", a country code that does not start with 0, up to 15 digits in all. */
const E164 = /^\+[1-9]\d{6,14}$/;

/** An Ethiopian mobile number without its country code: 9… or 7… and eight more digits. */
const ETHIOPIAN_MOBILE = /^[79]\d{8}$/;

export function parsePhone(raw: string): PhoneCheck {
  const typed = raw.trim();
  if (typed === "") return { ok: false, reason: "empty" };
  if (!/^\+?[\d\s().-]+$/.test(typed)) return { ok: false, reason: "characters" };
  const compact = typed.replace(SEPARATORS, "");
  const digits = compact.startsWith("+") ? compact.slice(1) : compact;
  if (digits === "" || /\D/.test(digits)) return { ok: false, reason: "characters" };

  let e164: string;
  if (compact.startsWith("+")) {
    e164 = compact;
  } else if (digits.startsWith("00")) {
    e164 = `+${digits.slice(2)}`; // "00" is the international call prefix, as the API reads it too
  } else if (/^0[79]\d{8}$/.test(digits)) {
    e164 = `+251${digits.slice(1)}`;
  } else if (ETHIOPIAN_MOBILE.test(digits)) {
    e164 = `+251${digits}`;
  } else if (/^251[79]\d{8}$/.test(digits)) {
    e164 = `+${digits}`;
  } else {
    // Another country's number must say so with its "+": a bare 11-digit string could be anybody's.
    return { ok: false, reason: "format" };
  }
  return E164.test(e164) ? { ok: true, e164 } : { ok: false, reason: "format" };
}

/** The E.164 number, or undefined when what was typed is not a phone number. */
export function toE164(typed: string): string | undefined {
  const checked = parsePhone(typed);
  return checked.ok ? checked.e164 : undefined;
}

/** True for a phone number in the shape the API takes (E.164). */
export const isE164 = (value: string): boolean => E164.test(value);
