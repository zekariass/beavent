import { chromium, expect as baseExpect, test, type Browser, type Page } from "@playwright/test";
import { api, sql } from "../tests/seed.ts";
import { seedDoorEvent, voidTicket, type DoorEvent } from "../tests/door-support.ts";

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
  await page.waitForTimeout(500);
  await page.screenshot({ path: `test-results/visual/${name}.png`, fullPage: false });
}

const shown = (page: Page, text: string | RegExp) =>
  page.getByText(text).filter({ visible: true }).first();

/** The serial row of "Find a ticket" (a button on the web build). */
const serialRow = (page: Page) =>
  page
    .getByRole("button", { name: /Serial|መለያ ቁጥር/ })
    .or(page.getByRole("link", { name: /Serial|መለያ ቁጥር/ }))
    .first();

async function checkIn(page: Page, serial: string) {
  const field = page.getByLabel(/Name, phone or serial|ስም፣ ስልክ ወይም መለያ ቁጥር/);
  await field.fill(serial);
  await serialRow(page).click();
}

async function dismiss(page: Page) {
  const next = page.getByRole("button", { name: /Scan next ticket|ቀጣዩን ቲኬት ይቃኙ/ });
  if (await next.isVisible().catch(() => false)) await next.click();
  else await page.waitForTimeout(1800);
}

/**
 * Plan 7.3, the door scanner in the business app (web build): pairing, home, the result panels, offline and a revoked
 * phone, in Amharic and English, light and dark, at a phone width. The camera cannot run in a browser: the scan screen
 * shows the camera permission state of a headless browser, and tickets are checked in by serial, which takes the same
 * path as a scan. Screenshots: test-results/visual/door-*.png
 */
test("door scanner screens in every look", async ({ browser }) => {
  test.setTimeout(900_000);
  const door = await seedDoorEvent("Door look", ["Selam Bekele"]);
  for (const scheme of SCHEMES)
    for (const [language, locale] of LANGUAGES)
      if (!process.env.DOOR_LOOK || process.env.DOOR_LOOK === `${language}-${scheme}`)
        await look(browser, door, scheme, language, locale);
});

async function look(
  browser: Browser,
  door: DoorEvent,
  scheme: (typeof SCHEMES)[number],
  language: string,
  locale: string,
) {
  const tag = `door-${language}-${scheme}`;
  const am = language === "am";
  const [ok, again, voided] = await door.moreTickets("Selam Bekele", 3);
  const [offline] = await door.moreTickets("Dawit Haile", 1);
  voidTicket(voided!.id);
  const context = await browser.newContext({ locale, colorScheme: scheme, viewport: VIEW });
  const page = await context.newPage();
  await page.goto(`${BUSINESS_APP}/checkin`);
  await expect(page.getByLabel(am ? "የማጣመሪያ ኮድ" : "Pairing code")).toBeVisible();
  await shot(page, `${tag}-1-unpaired`);

  // A wrong code, then the right one.
  const field = page.getByLabel(am ? "የማጣመሪያ ኮድ" : "Pairing code");
  await field.fill("ZZZZ-ZZZZ");
  await page.getByRole("button", { name: am ? "ይህን ስልክ ያጣምሩ" : "Pair this phone" }).click();
  await expect(shown(page, am ? /ኮዱ አልሠራም/ : /That code didn't work/)).toBeVisible();
  await shot(page, `${tag}-2-wrong-code`);
  await field.fill(await door.pairingCode(`Gate ${scheme}`));
  await page.getByRole("button", { name: am ? "ይህን ስልክ ያጣምሩ" : "Pair this phone" }).click();
  await expect(shown(page, am ? /ከመስመር ውጭ ዝግጁ/ : /Ready offline/)).toBeVisible();
  await shot(page, `${tag}-3-home`);

  // Find a ticket: help, the name search signed out, then serials.
  await page
    .getByRole("button", { name: am ? "ቲኬት ይፈልጉ" : "Find a ticket" })
    .filter({ visible: true })
    .click();
  await expect(page.getByLabel(/Name, phone or serial|ስም፣ ስልክ ወይም መለያ ቁጥር/)).toBeVisible();
  await shot(page, `${tag}-4-lookup`);
  await page.getByLabel(/Name, phone or serial|ስም፣ ስልክ ወይም መለያ ቁጥር/).fill("Selam");
  await shot(page, `${tag}-5-lookup-sign-in`);

  await checkIn(page, ok!.serial);
  await expect(shown(page, am ? "ገብቷል" : "Admitted")).toBeVisible();
  await shot(page, `${tag}-6-admitted`);
  await page.waitForTimeout(1800);
  await checkIn(page, ok!.serial);
  await expect(shown(page, am ? "ቀድሞ ውስጥ ነው" : "Already inside")).toBeVisible();
  await shot(page, `${tag}-7-already-inside`);
  await dismiss(page);
  await checkIn(page, voided!.serial);
  await expect(shown(page, am ? "ቲኬቱ ዋጋ የለውም" : "Ticket no longer valid")).toBeVisible();
  await shot(page, `${tag}-8-void`);
  await dismiss(page);
  await checkIn(page, "0000-0000");
  await expect(shown(page, am ? "ቲኬቱ አልተገኘም" : "Ticket not found")).toBeVisible();
  await shot(page, `${tag}-9-not-found`);
  await dismiss(page);

  await page.goBack();
  // The scan screen (the headless browser has no camera permission).
  await page
    .getByRole("button", { name: am ? "ቲኬቶችን ይቃኙ" : "Scan tickets" })
    .filter({ visible: true })
    .click();
  await expect(
    page.getByRole("button", { name: am ? "ቃኚውን ዝጋ" : "Close the scanner" }),
  ).toBeVisible();
  await page.waitForTimeout(1500);
  await shot(page, `${tag}-10-scan`);
  await page.getByRole("button", { name: am ? "ቃኚውን ዝጋ" : "Close the scanner" }).click();

  await page
    .getByRole("button", { name: am ? "ቲኬት ይፈልጉ" : "Find a ticket" })
    .filter({ visible: true })
    .click();
  // The date is not open yet, and then it is over.
  sql(
    `update events.occurrences set starts_at = now() + interval '10 hours', ends_at = now() + interval '13 hours' where id = '${door.occurrenceId}'`,
  );
  await checkIn(page, again!.serial);
  await expect(shown(page, am ? "በሮች ገና አልተከፈቱም" : "Doors are not open yet")).toBeVisible();
  await shot(page, `${tag}-10-not-yet-open`);
  await dismiss(page);
  sql(
    `update events.occurrences set starts_at = now() - interval '20 hours', ends_at = now() - interval '17 hours' where id = '${door.occurrenceId}'`,
  );
  await checkIn(page, again!.serial);
  await expect(shown(page, am ? "ትክክለኛ ቀን አይደለም" : "Wrong date")).toBeVisible();
  await shot(page, `${tag}-11-date-over`);
  await dismiss(page);
  sql(
    `update events.occurrences set starts_at = now() - interval '1 hour', ends_at = now() + interval '3 hours' where id = '${door.occurrenceId}'`,
  );

  // Offline: the phone decides from the manifest and queues.
  await context.setOffline(true);
  await checkIn(page, offline!.serial);
  await expect(shown(page, am ? "ገብቷል" : "Admitted")).toBeVisible({ timeout: 30_000 });
  await shot(page, `${tag}-12-offline-admitted`);
  await dismiss(page);
  await page.goBack();
  await expect(shown(page, am ? /ከመስመር ውጭ · የሚላክ/ : /Offline · 1 scan to send/)).toBeVisible();
  await shot(page, `${tag}-13-home-offline`);

  // Back online: sent, and the counters show it.
  await context.setOffline(false);
  await expect(shown(page, am ? "መስመር ላይ · ሁሉም ተልኳል" : "Online · everything is sent")).toBeVisible({
    timeout: 90_000,
  });
  await shot(page, `${tag}-15-home-synced`);

  // The organizer removes the phone.
  const devices = await api(
    "GET",
    `/v1/orgs/${door.orgId}/events/${door.eventId}/devices`,
    undefined,
    door.token,
  );
  for (const d of devices.items as { id: string; status: string }[])
    if (d.status === "ACTIVE")
      await api(
        "POST",
        `/v1/orgs/${door.orgId}/events/${door.eventId}/devices/${d.id}/revoke`,
        {},
        door.token,
      );
  await page
    .getByRole("button", { name: am ? "አሁን አመሳስል" : "Sync now" })
    .filter({ visible: true })
    .click();
  await expect(shown(page, am ? /ከመግቢያው ተወግዷል/ : /removed from the door/)).toBeVisible({
    timeout: 60_000,
  });
  await shot(page, `${tag}-16-revoked`);
  await context.close();
}

/**
 * The scan screen with a camera: Chromium's fake camera (a test pattern) stands in for the device camera, so the
 * layout of the live scanner (header, connection line, guide, hint, direction chips, "Find a ticket by hand") can be
 * looked at. The pattern holds no QR code: reading a code on a real device is not covered here.
 */
test("the scan screen with a camera", async () => {
  test.setTimeout(400_000);
  const door = await seedDoorEvent("Door camera", ["Selam Bekele"]);
  // Re-entry on, so the In / Out choice shows.
  sql(`update events.occurrences set allow_reentry = true where id = '${door.occurrenceId}'`);
  const browser = await chromium.launch({
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
  });
  for (const [scheme, language, locale] of [
    ["light", "en", "en-US"],
    ["dark", "am", "am-ET"],
  ] as const) {
    const am = language === "am";
    const context = await browser.newContext({
      locale,
      colorScheme: scheme,
      viewport: VIEW,
      permissions: ["camera"],
    });
    const page = await context.newPage();
    await page.goto(`${BUSINESS_APP}/checkin`);
    await page
      .getByLabel(am ? "የማጣመሪያ ኮድ" : "Pairing code")
      .fill(await door.pairingCode(`Camera ${scheme}`));
    await page.getByRole("button", { name: am ? "ይህን ስልክ ያጣምሩ" : "Pair this phone" }).click();
    await expect(shown(page, am ? /ከመስመር ውጭ ዝግጁ/ : /Ready offline/)).toBeVisible();
    await page
      .getByRole("button", { name: am ? "ቲኬቶችን ይቃኙ" : "Scan tickets" })
      .filter({ visible: true })
      .click();
    await expect(
      page.getByRole("button", { name: am ? "ቃኚውን ዝጋ" : "Close the scanner" }),
    ).toBeVisible();
    await page.waitForTimeout(4000);
    await shot(page, `door-${language}-${scheme}-20-scan-camera`);
    await context.close();
  }
  await browser.close();
});
