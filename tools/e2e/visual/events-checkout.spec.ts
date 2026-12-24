import { expect as baseExpect, test, type Page } from "@playwright/test";
import { api, sql } from "../tests/seed.ts";
import {
  guestOrderViaApi,
  seedPublishedEvent,
  signUp,
  ticketsOf,
  WEB,
  type SeededEvent,
} from "../tests/events-support.ts";
import { codeCount, codeFor, newPhone } from "../tests/support.ts";

const expect = baseExpect.configure({ timeout: 60_000 });
test.use({ actionTimeout: 30_000 });
const SCHEMES = ["light", "dark"] as const;
const LANGUAGES = [
  ["am", "am-ET"],
  ["en", "en-US"],
] as const;
const PHONE = { width: 360, height: 740 };
const NARROW = { width: 320, height: 640 };
const DESKTOP = { width: 1280, height: 800 };

/** Opens a page from scratch (going to the same address again with only a different `#` keeps the page's state). */
async function open(page: Page, url: string) {
  await page.goto("about:blank");
  await page.goto(url);
}

async function shot(page: Page, name: string) {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.waitForTimeout(500);
  await page.screenshot({ path: `test-results/visual/${name}.png`, fullPage: true });
}

/**
 * Plan 6.8 (web ticket checkout): the ticket list and its states (steppers, the all-in price, sold out, not yet on
 * sale, donation, nothing on sale), the order summary, the guest's details and inline sign-in, offline, and the order
 * page (waiting for payment with its countdown, confirmed, cancelled, expired, and not reachable), in both languages
 * and themes at phone and desktop width.
 */
test("events checkout · web, both languages, both themes", async ({ browser }) => {
  test.setTimeout(1_800_000);

  const main = await seedPublishedEvent(
    "Courtyard Jazz",
    [
      {
        name: "General",
        priceMinor: 50_000,
        quantity: 100,
        phases: [{ name: { en: "Early bird" }, priceMinor: 40_000, quantityLimit: 40 }],
      },
      { name: "Student", pricing: "FREE", quantity: 8 },
      { name: "VIP table", priceMinor: 1_200_000, quantity: 4, admissions: 8 },
      { name: "Support the band", pricing: "DONATION", priceMinor: 20_000, minPriceMinor: 10_000 },
      { name: "Last one", pricing: "FREE", quantity: 1 },
      {
        name: "Second release",
        priceMinor: 60_000,
        quantity: 10,
        salesStartAt: new Date(Date.now() + 10 * 86_400_000).toISOString(),
      },
    ],
    { buyerFeeBps: 400 },
  );
  // Someone takes the last free ticket.
  const buyer = await signUp();
  const listed = await ticketsOf(main);
  await api(
    "POST",
    "/v1/me/event-orders",
    {
      organizerSlug: main.salon.orgSlug,
      eventSlug: main.slug,
      occurrenceId: listed.occurrenceId,
      items: [{ ticketTypeId: main.types["Last one"], quantity: 1 }],
    },
    buyer.token,
  );
  const notYet: SeededEvent = await seedPublishedEvent("Opening Night", [
    {
      name: "Door ticket",
      priceMinor: 30_000,
      salesStartAt: new Date(Date.now() + 5 * 86_400_000).toISOString(),
    },
  ]);
  const gone = await seedPublishedEvent("Sold Out Gala", [
    { name: "Gala", pricing: "FREE", quantity: 1 },
  ]);
  const goneTickets = await ticketsOf(gone);
  await api(
    "POST",
    "/v1/me/event-orders",
    {
      organizerSlug: gone.salon.orgSlug,
      eventSlug: gone.slug,
      occurrenceId: goneTickets.occurrenceId,
      items: [{ ticketTypeId: gone.types["Gala"], quantity: 1 }],
    },
    (await signUp()).token,
  );

  // Orders of a guest, in every state: waiting for payment, confirmed, cancelled, expired.
  const items = (type: string, quantity: number) => [{ ticketTypeId: main.types[type]!, quantity }];
  const waiting = await guestOrderViaApi(main, items("General", 2));
  const confirmed = await guestOrderViaApi(main, items("Student", 1));
  const cancelled = await guestOrderViaApi(main, items("General", 1));
  const letGo = await fetch(
    `${process.env.API_URL ?? "http://localhost:8080"}/v1/public/event-orders/${cancelled.id}/cancel`,
    { method: "POST", headers: { "X-Order-Key": cancelled.key } },
  );
  expect(letGo.ok).toBe(true);
  const expired = await guestOrderViaApi(main, items("General", 1));
  sql(
    `update commerce.orders set expires_at = now() - interval '2 minutes' where id = '${expired.id}'`,
  );
  // The sweep that lets go of orders whose time ran out runs every 30 seconds.
  await new Promise((r) => setTimeout(r, 35_000));

  for (const [language, locale] of LANGUAGES) {
    for (const scheme of SCHEMES) {
      const context = await browser.newContext({
        locale,
        colorScheme: scheme,
        timezoneId: "Africa/Addis_Ababa",
      });
      await context.addCookies(
        [waiting, confirmed, cancelled, expired].map((o) => ({
          name: o.cookie,
          value: o.key,
          url: WEB,
        })),
      );
      const page = await context.newPage();
      const name = (what: string, size: string) => `events-${what}-${language}-${scheme}-${size}`;

      for (const [size, viewport] of [
        ["desktop", DESKTOP],
        ["phone", PHONE],
      ] as const) {
        await page.setViewportSize(viewport);

        // The list: steppers, early-bird and fee, admits 8, donation, sold out, not yet on sale.
        await open(page, `${WEB}${main.path(language)}#tickets`);
        await expect(page.locator("#tickets-title")).toBeVisible();
        await shot(page, name("tickets", size));

        // A choice: the price from the API, the order summary and the sticky bar.
        const more = page.locator("#tickets [role=group]").first().getByRole("button").nth(1);
        await more.click();
        await more.click();
        await expect(page.locator("#tickets [role=status] .animate-pulse")).toHaveCount(0);
        await expect(page.locator("#tickets button.bg-brand-gradient")).toBeEnabled();
        await shot(page, name("selection", size));

        // Offline while a choice is made.
        await context.setOffline(true);
        await expect(page.locator("#tickets [role=status]").first()).toBeVisible();
        await shot(page, name("offline", size));
        await context.setOffline(false);

        // Details: a guest by phone, then with the code field, then the inline sign-in.
        await page.locator("#tickets button.bg-brand-gradient").click();
        await expect(page.locator("#tickets input").first()).toBeVisible();
        await shot(page, name("details", size));
        const phone = newPhone();
        const seen = codeCount(phone);
        await page.locator("#tickets input[autocomplete=name]").fill("Meron Tesfaye");
        await page.locator("#tickets input[autocomplete=tel]").fill(phone);
        await page.locator("#tickets button.border-border-strong").first().click();
        await page
          .locator("#tickets input[autocomplete=one-time-code]")
          .fill(await codeFor(phone, seen));
        await shot(page, name("details-code", size));
        await page.locator("#tickets button.underline").last().click();
        await expect(page.locator("#tickets input[autocomplete=tel]")).toBeVisible();
        await shot(page, name("sign-in", size));
      }

      // Nothing to choose: not on sale yet, sold out.
      await page.setViewportSize(PHONE);
      await open(page, `${WEB}${notYet.path(language)}#tickets`);
      await expect(page.locator("#tickets-title")).toBeVisible();
      await shot(page, name("not-yet", "phone"));
      await open(page, `${WEB}${gone.path(language)}#tickets`);
      await expect(page.locator("#tickets-title")).toBeVisible();
      await shot(page, name("sold-out", "phone"));

      // The order, in each state.
      for (const [what, order] of [
        ["order-waiting", waiting],
        ["order-confirmed", confirmed],
        ["order-cancelled", cancelled],
        ["order-expired", expired],
      ] as const) {
        for (const [size, viewport] of [
          ["desktop", DESKTOP],
          ["phone", PHONE],
        ] as const) {
          await page.setViewportSize(viewport);
          await page.goto(`${WEB}/${language}/tickets/order/${order.id}`);
          await expect(page.getByRole("status").first()).toBeVisible();
          await shot(page, name(what, size));
        }
      }
      // Waiting, after the payment page was cancelled; and narrow, with long Amharic and English lines.
      await page.setViewportSize(NARROW);
      await page.goto(`${WEB}/${language}/tickets/order/${waiting.id}?result=cancel`);
      await expect(page.getByRole("status").first()).toBeVisible();
      await shot(page, name("order-waiting-cancelled", "narrow"));
      await open(page, `${WEB}${main.path(language)}#tickets`);
      await page.locator("#tickets [role=group]").first().getByRole("button").nth(1).click();
      await expect(page.locator("#tickets button.bg-brand-gradient")).toBeEnabled();
      await page.locator("#tickets button.bg-brand-gradient").click();
      await shot(page, name("details", "narrow"));
      await context.close();

      // Another browser: no key, signed out.
      const stranger = await browser.newContext({
        locale,
        colorScheme: scheme,
        timezoneId: "Africa/Addis_Ababa",
        viewport: PHONE,
      });
      const lost = await stranger.newPage();
      await lost.goto(`${WEB}/${language}/tickets/order/${waiting.id}`);
      await expect(lost.getByRole("heading", { level: 1 })).toBeVisible();
      await shot(lost, name("order-unreachable", "phone"));
      await stranger.close();
    }
  }
});
