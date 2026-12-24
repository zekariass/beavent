import { minorFromInput, money, toPlainAmount } from "@beavent/money";

/** Birr as typed ("1,250.50") to minor units; 0 for an empty or unreadable field (exact, never through floating point). */
export const minorOrZero = (text: string): number => minorFromInput(text) ?? 0;

/** Minor units as a plain amount to put in a field ("1250", "1250.50"): no currency symbol, no trailing zero digits. */
export const birrText = (minor: number): string => toPlainAmount(money(minor, "ETB"));
