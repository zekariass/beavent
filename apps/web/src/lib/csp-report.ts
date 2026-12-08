/**
 * What the web platform keeps of a browser's script-policy violation report (SEC-12). Reports can carry the full
 * address of the page, which may hold a one-time token or a name in the query, and the text of the blocked script
 * sample. Only the directive, the kind of thing blocked, and addresses reduced to origin and path are kept; query,
 * fragment, script samples, user agent and client address are dropped. Works for both report formats
 * (`application/csp-report` and `application/reports+json`).
 */

export type Violation = {
  directive: string;
  blocked: string;
  page: string;
  source: string;
  line: number | null;
  disposition: string;
};

const MAX_FIELD = 200;

/** Origin and path of an address; `inline`, `eval` and similar keywords pass through; everything else is "other". */
export function stripAddress(value: unknown): string {
  if (typeof value !== "string" || value === "") return "";
  if (/^[a-z-]+$/.test(value)) return value.slice(0, 30);
  try {
    const url = new URL(value);
    if (url.protocol === "data:" || url.protocol === "blob:") return url.protocol;
    return `${url.origin}${url.pathname}`.slice(0, MAX_FIELD);
  } catch {
    return "other";
  }
}

function word(value: unknown): string {
  return typeof value === "string" && /^[a-z0-9-]{1,60}$/.test(value) ? value : "";
}

function fromBody(body: Record<string, unknown>): Violation | null {
  const directive = word(
    body["effective-directive"] ?? body["effectiveDirective"] ?? body["violated-directive"],
  );
  if (!directive) return null;
  const line = body["line-number"] ?? body["lineNumber"];
  return {
    directive,
    blocked: stripAddress(body["blocked-uri"] ?? body["blockedURL"]),
    page: stripAddress(body["document-uri"] ?? body["documentURL"]),
    source: stripAddress(body["source-file"] ?? body["sourceFile"]),
    line: typeof line === "number" && Number.isFinite(line) ? Math.trunc(line) : null,
    disposition: body["disposition"] === "enforce" ? "enforce" : "report",
  };
}

/** The violations in a parsed report body, at most ten; anything unexpected is ignored. */
export function violations(parsed: unknown): Violation[] {
  const items: unknown[] = Array.isArray(parsed) ? parsed : [parsed];
  const found: Violation[] = [];
  for (const item of items.slice(0, 10)) {
    if (typeof item !== "object" || item === null) continue;
    const record = item as Record<string, unknown>;
    const body = record["csp-report"] ?? record["body"];
    if (typeof body !== "object" || body === null) continue;
    const violation = fromBody(body as Record<string, unknown>);
    if (violation) found.push(violation);
  }
  return found;
}

/**
 * Fixed-window counter per key, with a bounded number of keys, so a flood of reports costs the server a few counters
 * and a few log lines and no more. Per instance; the reports are a sample, so that is enough.
 */
export function createWindowLimiter(
  limit: number,
  windowMs: number,
  maxKeys: number,
  now = Date.now,
) {
  let windowStart = now();
  let counts = new Map<string, number>();
  return (key: string): boolean => {
    const current = now();
    if (current - windowStart >= windowMs) {
      windowStart = current;
      counts = new Map();
    }
    const seen = counts.get(key);
    if (seen === undefined && counts.size >= maxKeys) return false;
    const next = (seen ?? 0) + 1;
    counts.set(key, next);
    return next <= limit;
  };
}
