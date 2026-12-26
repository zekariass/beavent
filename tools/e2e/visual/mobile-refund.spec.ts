import { expect as baseExpect, test, type Browser, type Page } from "@playwright/test";
import { query, seedPaidBooking } from "../tests/seed.ts";
import { codeCount, codeFor, sendCode } from "../tests/support.ts";

const MOBILE = process.env.MOBILE_URL ?? "http://localhost:19006";
const BUSINESS_APP = process.env.BUSINESS_MOBILE_URL ?? "http://localhost:19007";
const expect = baseExpect.configure({ timeout: 90_000 });
test.use({ actionTimeout: 90_000 });

const SCHEMES = ["light", "dark"] as const;
const LANGUAGES = [
  ["am", "am-ET"],
  ["en", "en-US"],
] as const;
const VIEW = { width: 390, height: 844 };

async function shot(page: Page, name: string) {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.waitForTimeout(800);
  await page.screenshot({ path: `test-results/visual/${name}.png`, fullPage: true });
}

async function signIn(page: Page, url: string, phone: string) {
  await page.goto(url);
  const open = page
    .getByRole("button", { name: "Sign in", exact: true })
    .filter({ visible: true })
    .first();
  if (
    await open.waitFor({ state: "visible", timeout: 20_000 }).then(
      () => true,
      () => false,
    )
  )
    await open.click();
  await page
    .getByLabel(/Phone number or email/)
    .filter({ visible: true })
    .first()
    .fill(phone);
  const seen = codeCount(phone);
  await sendCode(
    page.getByRole("button", { name: "Send code" }).filter({ visible: true }).first(),
    phone,
  );
  await page.getByLabel(/Code sent to/).fill(await codeFor(phone, seen));
  await page.getByRole("button", { name: "Sign in" }).filter({ visible: true }).first().click();
}

/** The same screens in both languages and themes, each in a context with the signed-in session of the first. */
async function everyLook(
  browser: Browser,
  session: Record<string, string>,
  url: string,
  name: string,
  ready: (page: Page) => Promise<void>,
  extra?: (page: Page, tag: string) => Promise<void>,
) {
  for (const scheme of SCHEMES) {
    for (const [language, locale] of LANGUAGES) {
      const context = await browser.newContext({
        locale,
        colorScheme: scheme,
        timezoneId: "Africa/Addis_Ababa",
        viewport: VIEW,
      });
      // The apps keep the session in the tab's session storage on the web: hand it to the new tab.
      await context.addInitScript((entries) => {
        for (const [key, value] of Object.entries(entries))
          globalThis.sessionStorage.setItem(key, value);
      }, session);
      const page = await context.newPage();
      await page.goto(url);
      await ready(page);
      await shot(page, `${name}-${language}-${scheme}`);
      if (extra) await extra(page, `${name}-${language}-${scheme}`);
      await context.close();
    }
  }
}

/**
 * Plan 5.1 and 5.2 in the two mobile apps (web builds): the customer's refund request on a booking, the business's
 * waiting requests and its refund screen, in both languages and themes.
 */
test("mobile refund screens · both languages, both themes", async ({ browser }) => {
  test.setTimeout(1_800_000);
  const { salon, booked } = await seedPaidBooking("Abeba Beauty");
  const order = query(`select order_id from scheduling.appointments where id = '${booked.id}'`)[0]!;

  const customer = await browser.newContext({ locale: "en-US", viewport: VIEW });
  const app = await customer.newPage();
  await app.waitForTimeout(31_000);
  await signIn(app, `${MOBILE}/bookings`, booked.phone);
  await expect(app.getByText("Abeba Beauty").filter({ visible: true }).first()).toBeVisible();
  const customerState = await app.evaluate(
    () => ({ ...globalThis.sessionStorage }) as Record<string, string>,
  );
  const appointment = `${MOBILE}/appointment/${booked.id}`;

  // Asking: the panel closed, then with the form open.
  await everyLook(
    browser,
    customerState,
    appointment,
    "mobile-refund-customer-ask",
    async (page) => {
      await page.waitForTimeout(4000); // the first look at a screen compiles it
    },
    async (page, tag) => {
      const ask = page
        .getByRole("button", { name: /Ask for a refund|ገንዘብ/ })
        .filter({ visible: true })
        .first();
      if (await ask.isVisible().catch(() => false)) {
        await ask.click();
        await page.waitForTimeout(500);
        await shot(page, `${tag}-form`);
      }
    },
  );

  // A request is made (English), then the customer's booking shows it waiting.
  await app.goto(appointment);
  await app
    .getByRole("button", { name: "Ask for a refund" })
    .filter({ visible: true })
    .first()
    .click();
  await app.getByLabel("How much (birr)").filter({ visible: true }).fill("200");
  await app
    .getByLabel("Tell them what happened")
    .filter({ visible: true })
    .fill("Hana was an hour late");
  await app
    .getByRole("button", { name: "Send the request" })
    .filter({ visible: true })
    .first()
    .click();
  await expect(app.getByText(/Your request for Br\s200/).first()).toBeVisible();
  await everyLook(
    browser,
    customerState,
    appointment,
    "mobile-refund-customer-waiting",
    async (page) => {
      await page.waitForTimeout(2500);
    },
  );

  // The business: the waiting request, and the refund screen of the paid order.
  const staff = await browser.newContext({ locale: "en-US", viewport: VIEW });
  const biz = await staff.newPage();
  await biz.waitForTimeout(31_000);
  await signIn(biz, BUSINESS_APP, salon.phone);
  await expect(
    biz.getByText("Today", { exact: true }).filter({ visible: true }).first(),
  ).toBeVisible();
  // The business app keeps its session across reloads of one tab (not in a form another tab can copy), so the screens are
  // taken in this tab: the theme from the browser, the language from the app's own switch on More.
  for (const [language, label] of [
    ["en", "English"],
    ["am", "አማርኛ"],
  ] as const) {
    await biz.goto(`${BUSINESS_APP}/more`);
    await biz.getByText(label, { exact: true }).filter({ visible: true }).first().click();
    for (const scheme of SCHEMES) {
      await biz.emulateMedia({ colorScheme: scheme });
      await biz.goto(`${BUSINESS_APP}/refund-requests`);
      await expect(biz.locator("body")).toContainText("Hana");
      await shot(biz, `mobile-refund-business-requests-${language}-${scheme}`);
      await biz.goto(`${BUSINESS_APP}/refund/${order}`);
      await biz.waitForTimeout(4000);
      await shot(biz, `mobile-refund-business-refund-${language}-${scheme}`);
    }
  }
  await customer.close();
  await staff.close();
});
