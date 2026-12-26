import { readFileSync } from "node:fs";
import { expect, type Locator, type Page } from "@playwright/test";

const API_LOG = process.env.API_LOG ?? "";

function codes(destination: string): string[] {
  const pattern = new RegExp(`to ${destination.replace(/[+.]/g, "\\$&")}\\] .*?(\\d{6})`, "g");
  return [...readFileSync(API_LOG, "utf8").matchAll(pattern)].map((m) => m[1]!);
}

/** How many codes the `log` SMS/email provider has written for this destination so far. */
export const codeCount = (destination: string): number => codes(destination).length;

/**
 * The newest one-time code for this phone number or address, waiting until there are more than `seen` codes (pass
 * `codeCount(...)` taken before requesting, so an older code is never returned).
 */
export async function codeFor(destination: string, seen = 0): Promise<string> {
  // A minute: the message is sent by a worker that polls, and an API under load (or a database that restarts) is slow.
  for (let attempt = 0; attempt < 300; attempt += 1) {
    const all = codes(destination);
    if (all.length > seen) return all.at(-1)!;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`no new code for ${destination} in ${API_LOG}`);
}

/**
 * The Addis Ababa date (YYYY-MM-DD) of the first Monday-to-Friday day that is `fromDays` or more days ahead. For a
 * journey that books a long visit in the afternoon: the demo salon closes at 14:00 on Saturdays, so on a Saturday
 * the desk asks "Book anyway" instead of booking.
 */
export function nextWeekday(fromDays = 1): string {
  for (let n = fromDays; n < fromDays + 7; n += 1) {
    const local = new Date(Date.now() + (3 + n * 24) * 3600_000);
    if (local.getUTCDay() >= 1 && local.getUTCDay() <= 5) return local.toISOString().slice(0, 10);
  }
  throw new Error("no weekday within a week");
}

/**
 * A short lowercase marker for names, titles and references that a journey searches for. The clock alone is not
 * unique: specs that start in the same millisecond on different workers (or `--repeat-each` runs) got the same one and
 * found each other's rows.
 */
export const uniqueTag = (): string =>
  `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export const newPhone = () => `+2519${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;

/**
 * A phone number whose last four digits are `ending`. The payment stubs decide what a payer does by them (ArifPay stub:
 * 0001 pays, 0002 is declined, 0003 never pays, 0005 pays without a notification).
 */
export const phoneEnding = (ending: string) =>
  `+2519${String(Math.floor(Math.random() * 1e4)).padStart(4, "0")}${ending}`;

/**
 * Taps "Send code" and makes sure the request reached the API (a new line in its log). A page that was opened a moment
 * ago may not be interactive yet, and a tap on its button is then lost: it is tried again, a few times.
 */
export async function sendCode(button: Locator, destination: string): Promise<void> {
  const seen = codeCount(destination);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (attempt === 0) await button.click();
    else await button.click({ timeout: 5_000 }).catch(() => undefined);
    for (let waited = 0; waited < 20_000; waited += 250) {
      if (codeCount(destination) > seen) return;
      await new Promise((r) => setTimeout(r, 250));
    }
  }
}

/**
 * The gift card code the `log` SMS provider wrote for this phone number (plan 3.8), waiting for it to arrive. The API
 * must run with `BEAVENT_RETENTION_WORKER_INTERVAL_MS=2000` so cards are delivered within seconds.
 */
export async function giftCardCodeFor(destination: string): Promise<string> {
  const pattern = new RegExp(
    `to ${destination.replace(/[+.]/g, "\\$&")}\\] .*?([A-Z2-9]{4}(?:-[A-Z2-9]{4}){3})`,
    "g",
  );
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const found = [...readFileSync(API_LOG, "utf8").matchAll(pattern)];
    if (found.length > 0) return found.at(-1)![1]!;
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`no gift card code for ${destination} in ${API_LOG}`);
}

/**
 * The `/u/<token>` stop link in the newest text message the `log` provider wrote for this phone number that contains
 * `fragment` (plan 8.5), waiting for it to arrive. The API must run with the marketing worker every few seconds and
 * without the 20:00 to 08:00 hold: `BEAVENT_MARKETING_WORKER_INTERVAL_MS=2000 BEAVENT_MARKETING_QUIET_FROM=03:00
 * BEAVENT_MARKETING_QUIET_TO=03:01`.
 */
export async function campaignTokenFor(destination: string, fragment: string): Promise<string> {
  const pattern = new RegExp(
    `to ${destination.replace(/[+.]/g, "\\$&")}\\] [^\\n]*${fragment}[^\\n]*?/u/([a-z0-9]{16})`,
    "g",
  );
  for (let attempt = 0; attempt < 150; attempt += 1) {
    const found = [...readFileSync(API_LOG, "utf8").matchAll(pattern)];
    if (found.length > 0) return found.at(-1)![1]!;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`no campaign message for ${destination} in ${API_LOG}`);
}

/** The link of the newest receipt text the `log` SMS provider wrote for this phone number (plan 4.3). */
export async function receiptLinkFor(destination: string): Promise<string> {
  const pattern = new RegExp(
    `to ${destination.replace(/[+.]/g, "\\$&")}\\] .*?(https?://\\S*/receipt/[A-Za-z0-9_-]{43})`,
    "g",
  );
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const found = [...readFileSync(API_LOG, "utf8").matchAll(pattern)];
    if (found.length > 0) return found.at(-1)![1]!;
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`no receipt link for ${destination} in ${API_LOG}`);
}

/**
 * The admin queues are paged, oldest first, and a stack that was used before keeps many entries: follow "Next page"
 * until the wanted entry is on the page, then return it. The page is drawn after the load event, so wait for the
 * network to settle before looking: counting the rows of a page that is not drawn yet stops at its first page.
 */
export async function followPages(page: Page, wanted: Locator): Promise<Locator> {
  await page.waitForLoadState("networkidle");
  for (let pages = 0; pages < 40 && (await wanted.count()) === 0; pages++) {
    const next = page.getByRole("link", { name: "Next page" });
    if ((await next.count()) === 0) break;
    const from = page.url();
    const before = await page.locator("main").innerText();
    await next.click();
    await page.waitForURL((url) => url.toString() !== from);
    // The address changes before the next page is drawn: looking at the old page again would skip the new one.
    await expect.poll(() => page.locator("main").innerText()).not.toBe(before);
  }
  return wanted;
}
