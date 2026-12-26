import { expect as baseExpect, test, type Page } from "@playwright/test";
import { api, bookAsCustomer, firstFreeStart, query, seedSalon } from "../tests/seed.ts";
import { codeCount, codeFor, sendCode } from "../tests/support.ts";

const WEB = process.env.WEB_URL ?? "http://localhost:3000";
const MOBILE = process.env.MOBILE_URL ?? "http://localhost:19006";
const expect = baseExpect.configure({ timeout: 60_000 });
const SCHEMES = ["light", "dark"] as const;
const LANGUAGES = [
  ["am", "am-ET"],
  ["en", "en-US"],
] as const;
const PHONE = { width: 360, height: 740 };
const DESKTOP = { width: 1280, height: 800 };

async function shot(page: Page, name: string) {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.waitForTimeout(600);
  await page.screenshot({ path: `test-results/visual/${name}.png`, fullPage: true });
}

/**
 * Plan 8.4, the inbox on the web and in the consumer app (web build): signed out, with messages (some unread), and
 * empty, in both languages and themes, at phone and desktop width.
 */
test("inbox · web and consumer app, both languages, both themes", async ({ browser }) => {
  test.setTimeout(1_800_000);
  const salon = await seedSalon("Abeba Beauty");
  const day = (n: number) =>
    new Date(Date.now() + (3 + n * 24) * 3600_000).toISOString().slice(0, 10);
  // Ranges: the salon is closed on Sundays, so one day can have no times.
  const first = await bookAsCustomer(salon, await firstFreeStart(salon, day(7), day(9)), "Meron");
  const second = await bookAsCustomer(
    salon,
    await firstFreeStart(salon, day(10), day(13)),
    "Meron",
  );
  // One person with two bookings: the second customer's confirmation is moved to the first's account, and the first
  // booking's message is already read.
  const user = query(`select id from iam.users where phone_e164 = '${first.phone}'`)[0]!;
  await new Promise((r) => setTimeout(r, 8000));
  query(
    `update comms.notifications set recipient_user_id = '${user}', recipient_customer_id = null where data->>'appointmentId' = '${second.id}' and template_code = 'APPOINTMENT_CONFIRMED' returning id`,
  );
  const mine = await api("GET", "/v1/me/inbox", undefined, first.token);
  expect(mine.items.length).toBeGreaterThanOrEqual(2);
  await api("POST", `/v1/me/inbox/${mine.items.at(-1).id}/read`, undefined, first.token);

  // Sign in once on the web (a new code can be sent 30 seconds after the last one) and keep the cookies.
  const signing = await browser.newContext({ locale: "en-US", timezoneId: "Africa/Addis_Ababa" });
  const login = await signing.newPage();
  await login.waitForTimeout(31_000);
  await login.goto(`${WEB}/en/account/inbox`);
  await login.getByRole("textbox", { name: "Phone number", exact: true }).fill(first.phone);
  const seenWeb = codeCount(first.phone);
  await sendCode(login.getByRole("button", { name: "Send code" }), first.phone);
  await login.getByLabel(/Code sent to/).fill(await codeFor(first.phone, seenWeb));
  await login.getByRole("button", { name: "Sign in" }).click();
  await expect(login.getByRole("link", { name: "Choose how you are reminded" })).toBeVisible();
  const cookies = await signing.cookies();
  await signing.close();

  for (const [language, locale] of LANGUAGES) {
    for (const scheme of SCHEMES) {
      const context = await browser.newContext({
        locale,
        colorScheme: scheme,
        timezoneId: "Africa/Addis_Ababa",
      });
      const web = await context.newPage();
      for (const [viewport, size] of [
        ["desktop", DESKTOP],
        ["phone", PHONE],
      ] as const) {
        await web.setViewportSize(size);
        await web.goto(`${WEB}/${language}/account/inbox`);
        await expect(web.locator("main").first()).toBeVisible();
        await shot(web, `inbox-web-signedout-${language}-${scheme}-${viewport}`);
      }
      await context.addCookies(cookies);
      for (const [viewport, size] of [
        ["desktop", DESKTOP],
        ["phone", PHONE],
      ] as const) {
        await web.setViewportSize(size);
        await web.goto(`${WEB}/${language}/account/inbox`);
        await expect(web.getByRole("heading", { level: 2 }).first()).toBeVisible();
        await shot(web, `inbox-web-items-${language}-${scheme}-${viewport}`);
      }
      await context.close();
    }
  }

  // --- the app (web build): one session, the same screens in each look ---
  const appContext = await browser.newContext({
    locale: "en-US",
    viewport: { width: 390, height: 844 },
  });
  const app = await appContext.newPage();
  await app.goto(`${MOBILE}/account`);
  await app
    .getByRole("button", { name: "Sign in", exact: true })
    .filter({ visible: true })
    .first()
    .click();
  await app
    .getByLabel(/Phone number or email/)
    .filter({ visible: true })
    .first()
    .fill(first.phone);
  const seen = codeCount(first.phone);
  await sendCode(
    app.getByRole("button", { name: "Send code" }).filter({ visible: true }).first(),
    first.phone,
  );
  await app.getByRole("textbox", { name: "Six-digit code" }).fill(await codeFor(first.phone, seen));
  await app.getByRole("button", { name: "Sign in" }).filter({ visible: true }).first().click();
  await app.waitForTimeout(3000);
  const session = await app.evaluate(
    () => ({ ...globalThis.sessionStorage }) as Record<string, string>,
  );
  await appContext.close();

  for (const [language, locale] of LANGUAGES) {
    for (const scheme of SCHEMES) {
      const context = await browser.newContext({
        locale,
        colorScheme: scheme,
        timezoneId: "Africa/Addis_Ababa",
        viewport: { width: 390, height: 844 },
      });
      await context.addInitScript((entries) => {
        for (const [key, value] of Object.entries(entries))
          globalThis.sessionStorage.setItem(key, value);
      }, session);
      const page = await context.newPage();
      await page.goto(`${MOBILE}/account`);
      await page.waitForTimeout(6000);
      await shot(page, `inbox-app-account-${language}-${scheme}`);
      await page.goto(`${MOBILE}/inbox`);
      await page.waitForTimeout(5000);
      await shot(page, `inbox-app-items-${language}-${scheme}`);
      await context.close();
    }
  }
});
