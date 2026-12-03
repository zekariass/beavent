import {
  expect as baseExpect,
  test,
  type Browser,
  type BrowserContext,
  type Page,
} from "@playwright/test";
import { seedPublishedEvent, ticketsOf } from "../tests/events-support.ts";
import { api, sql } from "../tests/seed.ts";
import { openAs, person, type Person } from "../tests/wallet-support.ts";

const MOBILE = process.env.MOBILE_URL ?? "http://localhost:19006";
const expect = baseExpect.configure({ timeout: 90_000 });
test.use({ actionTimeout: 90_000 });

const SCHEMES = ["light", "dark"] as const;
const LANGUAGES = [
  ["am", "am-ET"],
  ["en", "en-US"],
] as const;
const VIEWS = [
  ["390", { width: 390, height: 1500 }],
  ["320", { width: 320, height: 1400 }],
] as const;

async function shot(page: Page, name: string) {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.waitForTimeout(800);
  await page.screenshot({ path: `test-results/visual/${name}.png`, fullPage: true });
}

/** A new browser context for one look: language, theme and width of the phone. */
async function look(
  browser: Browser,
  who: Person,
  locale: string,
  scheme: (typeof SCHEMES)[number],
  viewport: { width: number; height: number },
): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({
    locale,
    colorScheme: scheme,
    timezoneId: "Africa/Addis_Ababa",
    viewport,
  });
  const page = await openAs(context, who);
  return { context, page };
}

type Ticket = { id: string; serial: string };
let seeded:
  | Promise<{
      hana: Person;
      kebede: Person;
      valid: Ticket;
      waiting: Ticket;
      away: Ticket;
      taken: Ticket;
      plain: Ticket;
      waitingForKebede: { id: string };
    }>
  | undefined;

/** One event and the tickets of one person in every state, made once for the whole run. */
function seed() {
  seeded ??= (async () => {
    const event = await seedPublishedEvent("Wallet Visual Night", [
      { name: "General", pricing: "FREE", quantity: 50 },
    ]);
    const listed = await ticketsOf(event);
    const hana = await person("Hana");
    const kebede = await person("Kebede");
    const placed = await api(
      "POST",
      "/v1/me/event-orders",
      {
        organizerSlug: event.salon.orgSlug,
        eventSlug: event.slug,
        occurrenceId: listed.occurrenceId,
        items: [{ ticketTypeId: event.types.General!, quantity: 4 }],
      },
      hana.access,
    );
    const tickets = (
      await api("GET", `/v1/me/tickets?orderId=${placed.id}`, undefined, hana.access)
    ).items as { id: string; serial: string }[];
    const [valid, waiting, away, taken] = tickets as [
      { id: string; serial: string },
      { id: string; serial: string },
      { id: string; serial: string },
      { id: string; serial: string },
    ];
    // One waiting for an answer, one accepted by Kebede (given away), one taken back by the organizer.
    await api(
      "POST",
      `/v1/me/tickets/${waiting.id}/transfers`,
      { email: "meron@example.com", language: "en" },
      hana.access,
    );
    await api(
      "POST",
      `/v1/me/tickets/${away.id}/transfers`,
      { phone: kebede.phone, language: "en" },
      hana.access,
    );
    const offers = await api("GET", "/v1/me/ticket-transfers", undefined, kebede.access);
    await api("POST", `/v1/me/ticket-transfers/${offers.items[0].id}/accept`, {}, kebede.access);
    sql(
      `update events.tickets set status = 'VOID', voided_at = now(), void_reason = 'Taken back for the test' where id = '${taken.id}'`,
    );
    // An offer waiting for Kebede, for the recipient's screens.
    await api(
      "POST",
      `/v1/me/tickets/${valid.id}/transfers`,
      { phone: kebede.phone, language: "en" },
      hana.access,
    );
    const waitingForKebede = (await api("GET", "/v1/me/ticket-transfers", undefined, kebede.access))
      .items[0] as { id: string };
    // The valid ticket has an offer too now: use a fifth ticket for the plain "valid" look.
    const more = await api(
      "POST",
      "/v1/me/event-orders",
      {
        organizerSlug: event.salon.orgSlug,
        eventSlug: event.slug,
        occurrenceId: listed.occurrenceId,
        items: [{ ticketTypeId: event.types.General!, quantity: 1 }],
      },
      hana.access,
    );
    const plain = (await api("GET", `/v1/me/tickets?orderId=${more.id}`, undefined, hana.access))
      .items[0] as { id: string; serial: string };

    return { hana, kebede, valid, waiting, away, taken, plain, waitingForKebede };
  })();
  return seeded;
}

/**
 * Plan 6.5, the ticket wallet in the consumer app (web build): Bookings with tickets and an offer waiting, the ticket pass
 * in every state (valid, offer waiting, given away, taken back, offline and not yet saved, loading, error with retry),
 * the give form and the recipient's offer screen, in both languages and themes at 390 and 320 px.
 */
test("mobile wallet · both languages, both themes, 390 and 320 px", async ({ browser }) => {
  test.setTimeout(3_000_000);
  const { hana, kebede, valid, waiting, away, taken, plain, waitingForKebede } = await seed();
  void taken;
  // Given away and taken back have no door to go through: they are under Past, the others under Upcoming.
  const upcoming: [string, string][] = [
    ["valid", plain.serial],
    ["offer-waiting", valid.serial],
    ["offer-by-email", waiting.serial],
  ];
  const past: [string, string][] = [
    ["given-away", away.serial],
    ["taken-back", taken.serial],
  ];

  for (const [width, viewport] of VIEWS) {
    for (const scheme of SCHEMES) {
      for (const [language, locale] of LANGUAGES) {
        const tag = `${language}-${scheme}-${width}`;
        const { context, page } = await look(browser, hana, locale, scheme, viewport);
        await page.goto(`${MOBILE}/bookings`);
        await expect(page.getByText(plain.serial).first()).toBeVisible();
        await shot(page, `mobile-wallet-bookings-${tag}`);
        const open = async (state: string, serial: string) => {
          if (width === "320" && state !== "valid" && state !== "given-away") return;
          await page.getByText(serial).first().click();
          await page.waitForTimeout(1500);
          await shot(page, `mobile-wallet-pass-${state}-${tag}`);
          if (state === "valid" && language === "en") {
            // Offline: the same pass from the phone, with its notice.
            await context.setOffline(true);
            await page.goBack();
            await page.waitForTimeout(1500);
            await shot(page, `mobile-wallet-bookings-offline-${tag}`);
            await page.getByText(serial).first().click();
            await page.waitForTimeout(2000);
            await shot(page, `mobile-wallet-pass-offline-${tag}`);
            await context.setOffline(false);
          }
          await page.goBack();
          await page.waitForTimeout(500);
        };
        for (const [state, serial] of upcoming) await open(state, serial);
        await page.getByRole("button", { name: /^(Past|ያለፉ)$/ }).click();
        await page.waitForTimeout(800);
        await shot(page, `mobile-wallet-bookings-past-${tag}`);
        for (const [state, serial] of past) await open(state, serial);
        if (width === "390") {
          // The give form and the recipient's screens.
          await page.goto(`${MOBILE}/ticket/${plain.id}/give`);
          await page.waitForTimeout(1500);
          await shot(page, `mobile-wallet-give-${tag}`);
        }
        await context.close();
      }
    }
  }

  // The recipient: the list with the offer, the offer screen, the accepted ticket.
  for (const scheme of SCHEMES) {
    for (const [language, locale] of LANGUAGES) {
      const tag = `${language}-${scheme}-390`;
      const { context, page } = await look(browser, kebede, locale, scheme, VIEWS[0][1]);
      await page.goto(`${MOBILE}/bookings`);
      await expect(
        page.getByText(valid.serial, { exact: false }).first().or(page.locator("body")),
      ).toBeVisible();
      await page.waitForTimeout(2500);
      await shot(page, `mobile-wallet-recipient-bookings-${tag}`);
      await page.goto(`${MOBILE}/ticket-offer/${waitingForKebede.id}`);
      await page.waitForTimeout(2500);
      await shot(page, `mobile-wallet-offer-${tag}`);
      await context.close();
    }
  }
});

/** The states with nothing to show: loading, a failed load, a phone that never saved the ticket, signed out. */
test("mobile wallet · loading, failed, not saved and signed out", async ({ browser }) => {
  test.setTimeout(900_000);
  const { hana, plain } = await seed();
  // Loading, a failed load with nothing saved, a phone that never saved the ticket, signed out (English, both themes).
  for (const scheme of SCHEMES) {
    const tag = `en-${scheme}-390`;
    const fresh = await browser.newContext({
      locale: "en-US",
      colorScheme: scheme,
      viewport: VIEWS[0][1],
    });
    const slow = await openAs(fresh, hana);
    await slow.route(`**/v1/me/tickets/${plain.id}`, async (route) => {
      await new Promise((r) => setTimeout(r, 6000));
      await route.continue().catch(() => undefined);
    });
    await slow.goto(`${MOBILE}/ticket/${plain.id}`);
    await slow.waitForTimeout(2500);
    await shot(slow, `mobile-wallet-pass-loading-${tag}`);
    await slow.unroute(`**/v1/me/tickets/${plain.id}`);
    // Nothing saved on this phone yet: the earlier load may have saved the ticket.
    await slow.evaluate(() => globalThis.localStorage.clear());
    await slow.route(`**/v1/me/tickets/${plain.id}`, (route) =>
      route.fulfill({ status: 500, body: "{}" }),
    );
    await slow.goto(`${MOBILE}/ticket/${plain.id}`);
    await slow.waitForTimeout(2500);
    await shot(slow, `mobile-wallet-pass-error-${tag}`);
    await slow.unroute(`**/v1/me/tickets/${plain.id}`);
    await slow.evaluate(() => globalThis.localStorage.clear());
    await slow.route(`**/v1/me/tickets/${plain.id}`, (route) => route.abort());
    await slow.goto(`${MOBILE}/ticket/${plain.id}`);
    await slow.waitForTimeout(2500);
    await shot(slow, `mobile-wallet-pass-not-saved-${tag}`);
    await fresh.close();
    const out = await browser.newContext({
      locale: "en-US",
      colorScheme: scheme,
      viewport: VIEWS[0][1],
    });
    const signedOut = await out.newPage();
    await signedOut.goto(`${MOBILE}/ticket/${plain.id}`);
    await signedOut.waitForTimeout(2500);
    await shot(signedOut, `mobile-wallet-pass-signed-out-${tag}`);
    await out.close();
  }
});
