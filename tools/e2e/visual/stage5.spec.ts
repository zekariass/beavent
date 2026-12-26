import { execSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import { codeCount, codeFor, sendCode } from "../tests/support.ts";
import { query, seedFinanceStaff, seedPaidBooking } from "../tests/seed.ts";

const WEB = process.env.WEB_URL ?? "http://localhost:3000";
const ADMIN = `${WEB}/${process.env.ADMIN_PATH ?? "ops"}`;
const PHONE = { width: 360, height: 740 };
const DESKTOP = { width: 1280, height: 800 };
const SCHEMES = ["light", "dark"] as const;
const LANGUAGES = ["am", "en"] as const;

async function shot(page: Page, name: string) {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.screenshot({ path: `test-results/visual/${name}.png`, fullPage: true });
}

async function signIn(page: Page, url: string, phone: string, local: string) {
  await page.goto(url);
  await page.getByLabel(/Phone number/).fill(local);
  const seen = codeCount(phone);
  await sendCode(page.getByRole("button", { name: "Send code" }), phone);
  await page.getByLabel(/Code sent to/).fill(await codeFor(phone, seen));
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.endsWith("/sign-in"), { timeout: 60_000 });
  // The account pages sign in on the page itself (no redirect): go on only when the code step has closed.
  await expect(page.getByLabel(/Code sent to/)).toBeHidden({ timeout: 60_000 });
  await page.waitForLoadState("networkidle").catch(() => undefined);
}

/** One page in both languages and themes, at phone and desktop width. */
async function everyLook(
  page: Page,
  url: string,
  name: string,
  languages: readonly (typeof LANGUAGES)[number][] = LANGUAGES,
) {
  for (const scheme of SCHEMES) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const language of languages) {
      for (const [viewport, size] of [
        ["desktop", DESKTOP],
        ["phone", PHONE],
      ] as const) {
        await page.setViewportSize(size);
        await page.goto(url.replace("LANG", language));
        await expect(page.locator("main, body").first()).toBeVisible();
        await shot(page, `${name}-${language}-${scheme}-${viewport}`);
      }
    }
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize(DESKTOP);
}

/**
 * Stage 5 screens (plan 5.1 to 5.5): the customer's refund request, the business's refund page, requests list and money
 * report, and the admin pages for money owed and the fee policy.
 */
test("stage 5 · refunds, requests, money report and the admin pages", async ({ browser }) => {
  test.setTimeout(1_800_000);
  const { salon, booked } = await seedPaidBooking("Abeba Beauty");
  const order = query(`select order_id from scheduling.appointments where id = '${booked.id}'`)[0];
  const reviewer = await seedFinanceStaff();

  // The customer: the booking page with the panel to ask, then with a request waiting.
  const customer = await browser.newContext({ locale: "en-US", timezoneId: "Africa/Addis_Ababa" });
  const web = await customer.newPage();
  await web.waitForTimeout(31_000);
  await signIn(web, `${WEB}/en/account/bookings`, booked.phone, booked.phone);
  await everyLook(web, `${WEB}/LANG/account/bookings/${booked.id}`, "stage5-customer-booking");
  await web.goto(`${WEB}/en/account/bookings/${booked.id}`);
  await web.getByRole("button", { name: "Ask for a refund" }).click();
  await web.getByLabel("How much (birr)").fill("200");
  await web.getByLabel("Tell them what happened").fill("Hana was an hour late");
  await shot(web, "stage5-customer-ask-form-en-light-desktop");
  await web.getByRole("button", { name: "Send the request" }).click();
  await expect(web.getByText(/Your request for Br\s200/)).toBeVisible({ timeout: 30_000 });
  await everyLook(web, `${WEB}/LANG/account/bookings/${booked.id}`, "stage5-customer-waiting");

  // The business: the requests waiting, the refund page, the money report.
  const staff = await browser.newContext({ locale: "en-US", timezoneId: "Africa/Addis_Ababa" });
  const desk = await staff.newPage();
  await desk.waitForTimeout(31_000);
  await signIn(desk, `${WEB}/en/business/sign-in`, salon.phone, `0${salon.phone.slice(4)}`);
  const base = `${WEB}/LANG/business/o/${salon.orgId}`;
  await everyLook(desk, `${base}/refund-requests`, "stage5-business-requests");
  await everyLook(desk, `${base}/refund/${order}`, "stage5-business-refund");
  await everyLook(desk, `${base}/finance`, "stage5-business-finance");

  // The admin console, as someone in finance (viewing; changing needs a fresh code).
  const ops = await browser.newContext({ locale: "en-US", timezoneId: "Africa/Addis_Ababa" });
  const admin = await ops.newPage();
  await admin.waitForTimeout(31_000);
  await signIn(admin, `${ADMIN}/sign-in`, reviewer, reviewer);
  await everyLook(admin, `${ADMIN}/receivables`, "stage5-admin-receivables", ["en"]);
  await everyLook(admin, `${ADMIN}/fee-policies`, "stage5-admin-fee-policies", ["en"]);
  execSync("true");
  await customer.close();
  await staff.close();
  await ops.close();
});
