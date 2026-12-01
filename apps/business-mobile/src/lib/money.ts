/** Birr as typed ("1,250.50") to minor units; 0 for an empty or unreadable field. */
export function parseBirr(value: string): number {
  const n = Number(value.replace(/,/g, "").trim());
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0;
}

/** Minor units as a plain amount to put in a field ("1250", "1250.5"): no currency symbol, no trailing zeros. */
export function birrText(minor: number): string {
  const v = minor / 100;
  return Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/0$/, "");
}

/** The readable reason of an API problem response, else `fallback`. */
export function problemText(error: unknown, fallback: string): string {
  const p = error as { detail?: string; title?: string } | null | undefined;
  return p?.detail ?? p?.title ?? fallback;
}
