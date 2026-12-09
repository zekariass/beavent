/** A typed phone number as E.164: Ethiopian local numbers (09… or 07…) become +251…; anything else keeps its country code. */
export function normalizePhone(raw: string): string {
  const digits = raw.replace(/[^\d+]/g, "");
  if (/^0[79]\d{8}$/.test(digits)) return `+251${digits.slice(1)}`;
  return digits.startsWith("+") ? digits : `+${digits}`;
}

/** True for an E.164 number (the shape the API accepts). */
export const isPhone = (e164: string): boolean => /^\+[1-9][0-9]{6,14}$/.test(e164);

export type EmailCheck = "ok" | "invalid" | "plus";

/**
 * Checks an email address the way the API does before it sends a code: plain ASCII, one `@`, a real-looking domain,
 * no `+tag` (one inbox must not sit on two accounts). The server decides in the end; this only saves a round trip.
 */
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
