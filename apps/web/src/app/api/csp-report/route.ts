import { createWindowLimiter, violations } from "@/lib/csp-report";

const MAX_BODY_BYTES = 16 * 1024;
// Per address 20 reports a minute, 300 a minute in all (SEC-12): a real page produces a handful.
const perAddress = createWindowLimiter(20, 60_000, 5_000);
const everyone = createWindowLimiter(300, 60_000, 1);

/**
 * Receives script-policy violation reports from browsers (`report-uri`). Answers 204 whatever happens, logs one JSON
 * line per violation without personal data (see `lib/csp-report.ts`) and drops what is over the rate limits.
 */
export async function POST(request: Request) {
  const quiet = new Response(null, { status: 204 });
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) return quiet;
  const address = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  if (!perAddress(address) || !everyone("all")) return quiet;
  let parsed: unknown;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) return quiet;
    parsed = JSON.parse(text);
  } catch {
    return quiet;
  }
  for (const violation of violations(parsed)) {
    console.warn(JSON.stringify({ event: "csp.violation", ...violation }));
  }
  return quiet;
}
