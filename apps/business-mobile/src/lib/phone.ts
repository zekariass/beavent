/**
 * A phone number typed after the fixed "+251" of a phone field, as the international number the API wants: with or
 * without the leading 0 ("0915 22 33 44", "915223344"), or already with its country code. Anything else is passed on
 * as the person typed it (digits and a leading +), so the server can say it is not a number.
 */
export function toE164(typed: string): string | undefined {
  const digits = typed.replace(/[^\d+]/g, "");
  if (/^0[79]\d{8}$/.test(digits)) return `+251${digits.slice(1)}`;
  if (/^[79]\d{8}$/.test(digits)) return `+251${digits}`;
  return digits || undefined;
}
