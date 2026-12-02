import { expect as baseExpect, test, type Browser, type Page } from "@playwright/test";
import { api, sql } from "../tests/seed.ts";
import { seedPublishedEvent, ticketsOf } from "../tests/events-support.ts";
import { codeCount, codeFor } from "../tests/support.ts";

const BUSINESS_APP = process.env.BUSINESS_MOBILE_URL ?? "http://localhost:19007";
const expect = baseExpect.configure({ timeout: 60_000 });
test.use({ actionTimeout: 60_000 });

const SCHEMES = ["light", "dark"] as const;
const LANGUAGES = [
  ["am", "am-ET"],
  ["en", "en-US"],
] as const;
const VIEW = { width: 390, height: 844 };

async function shot(page: Page, name: string) {
  await page.waitForTimeout(600);
  await page.screenshot({ path: `test-results/visual/${name}.png`, fullPage: false });
}

const shown = (page: Page, text: string | RegExp) =>
  page.getByText(text).filter({ visible: true }).first();

/**
 * Plan 7.4 and 7.5 in the business app (web build): the live counters on the door home, and the "Sell tickets" flow of
 * a signed-in box office person (closed drawer, opening it, tickets and buyer, cash and change, the sold screen with
 * the ticket codes), in Amharic and English, light and dark, at a phone width. The camera cannot run in a browser.
 * Screenshots: test-results/visual/box-office-*.png
 */
test("live counters and the box office in every look", async ({ browser }) => {
  test.setTimeout(900_000);
  for (const scheme of SCHEMES)
    for (const [language, locale] of LANGUAGES)
      if (!process.env.DOOR_LOOK || process.env.DOOR_LOOK === `${language}-${scheme}`)
        await look(browser, scheme, language, locale);
});

async function look(
  browser: Browser,
  scheme: (typeof SCHEMES)[number],
  language: string,
  locale: string,
) {
  const tag = `box-office-${language}-${scheme}`;
  const am = language === "am";
  const event = await seedPublishedEvent("Box office look", [
    { name: "General", pricing: "PAID", priceMinor: 50_000, quantity: 100 },
    { name: "VIP", pricing: "PAID", priceMinor: 150_000, quantity: 3 },
    { name: "Free pass", pricing: "FREE", quantity: 20 },
  ]);
  const base = `/v1/orgs/${event.salon.orgId}/events/${event.eventId}`;
  const listed = await ticketsOf(event);
  const occurrenceId = listed.occurrenceId as string;
  sql(
    `update events.occurrences set starts_at = now() - interval '1 hour', ends_at = now() + interval '3 hours' where id = '${occurrenceId}'`,
  );
  // The organizer's phone has already sold some tickets, so the counters have something to show.
  const token = event.salon.token;
  await api(
    "POST",
    `${base}/box-office/drawer/open`,
    { occurrenceId, openingFloatMinor: 100_000 },
    token,
  );
  const sold = await api(
    "POST",
    `${base}/box-office/sales`,
    {
      occurrenceId,
      items: [{ ticketTypeId: event.types.General!, quantity: 3 }],
      buyerName: "Selam Bekele",
    },
    token,
    { "Idempotency-Key": `look-${Date.now()}-a` },
  );
  await api(
    "POST",
    `${base}/box-office/sales`,
    { occurrenceId, items: [{ ticketTypeId: event.types.VIP!, quantity: 2 }] },
    token,
    { "Idempotency-Key": `look-${Date.now()}-b` },
  );
  // Close the drawer again so the screen can show it closed and opening it.
  const drawer = await api(
    "GET",
    `${base}/box-office/drawer?occurrenceId=${occurrenceId}`,
    undefined,
    token,
  );
  await api(
    "POST",
    `${base}/box-office/drawer/${drawer.current.id}/close`,
    { countedMinor: drawer.current.expectedMinor },
    token,
  );

  const registered = await api(
    "POST",
    `${base}/devices`,
    { name: `Gate ${scheme}`, occurrenceId },
    token,
  );
  const context = await browser.newContext({ locale, colorScheme: scheme, viewport: VIEW });
  const page = await context.newPage();
  await page.goto(`${BUSINESS_APP}/checkin`);
  await page.getByLabel(am ? "የማጣመሪያ ኮድ" : "Pairing code").fill(registered.pairingCode);
  await page.getByLabel(am ? "የበሩ ስም (አማራጭ)" : "Gate name (optional)").fill("North gate");
  await shot(page, `${tag}-1-pair-with-gate`);
  await page.getByRole("button", { name: am ? "ይህን ስልክ ያጣምሩ" : "Pair this phone" }).click();
  await expect(shown(page, am ? /ከመስመር ውጭ ዝግጁ/ : /Ready offline/)).toBeVisible();

  // Two of the three tickets bought first come in through the north gate (a serial, as the camera cannot run here).
  await page
    .getByRole("button", { name: am ? "ቲኬት ይፈልጉ" : "Find a ticket" })
    .filter({ visible: true })
    .click();
  for (const ticket of sold.tickets.slice(0, 2)) {
    await page.getByLabel(/Name, phone or serial|ስም፣ ስልክ ወይም መለያ ቁጥር/).fill(ticket.serial);
    await page
      .getByRole("button", { name: /Serial|መለያ ቁጥር/ })
      .or(page.getByRole("link", { name: /Serial|መለያ ቁጥር/ }))
      .first()
      .click();
    await expect(shown(page, am ? "ገብቷል" : "Admitted")).toBeVisible();
    await page.waitForTimeout(1800);
  }
  await page.goBack();
  await expect(shown(page, am ? "በበሩ ላይ" : "At the door")).toBeVisible();
  await expect(shown(page, am ? "ገና የሚመጡ" : "Still to come")).toBeVisible();
  await page.waitForTimeout(6000); // the numbers are asked for every five seconds
  await shot(page, `${tag}-2-home-counters`);

  // Offline: the last numbers stay, and are said to be old.
  await context.setOffline(true);
  await expect(shown(page, am ? /የመጨረሻዎቹ ቁጥሮች/ : /Last numbers from/)).toBeVisible({
    timeout: 30_000,
  });
  await shot(page, `${tag}-3-counters-offline`);
  await context.setOffline(false);

  // Selling: signed out first.
  await page
    .getByRole("button", { name: am ? "ትኬት ሽጥ" : "Sell tickets" })
    .filter({ visible: true })
    .click();
  await expect(shown(page, am ? /በራስዎ መለያ ይግቡ/ : /Sign in with your own account/)).toBeVisible();
  await shot(page, `${tag}-4-sell-sign-in`);
  const seen = codeCount(event.salon.phone);
  await page
    .getByLabel(/Phone|Email|ስልክ/)
    .filter({ visible: true })
    .first()
    .fill(event.salon.phone);
  await page
    .getByRole("button", { name: /Send code|ኮድ ላክ/ })
    .filter({ visible: true })
    .first()
    .click();
  await page.getByLabel(/Code sent to|ተልኳል/).fill(await codeFor(event.salon.phone, seen));
  await page
    .getByRole("button", { name: /^Sign in$|^ግባ$|ይግቡ/ })
    .filter({ visible: true })
    .first()
    .click();

  await expect(shown(page, "General")).toBeVisible();
  await shot(page, `${tag}-5-sell-menu`);
  await page.getByRole("button", { name: am ? /አንድ General ጨምር/ : /Add one General/ }).click();
  await page.getByRole("button", { name: am ? /አንድ General ጨምር/ : /Add one General/ }).click();
  await page.getByRole("button", { name: am ? /አንድ VIP ጨምር/ : /Add one VIP/ }).click();
  await expect(shown(page, am ? "የገንዘብ መሳቢያው ተዘግቷል" : "The cash drawer is closed")).toBeVisible();
  await shot(page, `${tag}-6-sell-drawer-closed`);
  await page.getByLabel(am ? "መነሻ ገንዘብ (ብር)" : "Starting cash (birr)").fill("1000");
  await page.getByRole("button", { name: am ? "መሳቢያውን ክፈት" : "Open the drawer" }).click();
  await expect(shown(page, am ? /ተቀበል/ : /^Take /)).toBeVisible();
  await page
    .getByLabel(am ? "ስም" : "Name")
    .first()
    .fill("Dawit Haile");
  await page.getByLabel(am ? "ስልክ ቁጥር" : "Phone number").fill("0911223344");
  await page.getByLabel(am ? "የተቀበሉት ገንዘብ (ብር)" : "Cash received (birr)").fill("5000");
  await expect(shown(page, am ? /መልስ ስጥ/ : /Give back/)).toBeVisible();
  await shot(page, `${tag}-7-sell-cash-change`);
  await page.getByRole("button", { name: am ? /ተቀበል/ : /^Take / }).click();
  await expect(shown(page, am ? "ተሸጧል" : "Sold")).toBeVisible();
  await shot(page, `${tag}-8-sold`);

  // Sold out: the last places are taken by someone else while this person chooses.
  await page.getByRole("button", { name: am ? "ተጨማሪ ትኬት ሽጥ" : "Sell more tickets" }).click();
  await expect(shown(page, "General")).toBeVisible();
  await shot(page, `${tag}-9-sell-after`);
  await context.close();
}
