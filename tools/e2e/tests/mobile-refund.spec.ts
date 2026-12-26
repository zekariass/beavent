import { expect as baseExpect, test, type Page } from "@playwright/test";
import { api, seedPaidBooking, seedSalon } from "./seed.ts";
import { codeCount, codeFor, sendCode } from "./support.ts";

const MOBILE = process.env.MOBILE_URL ?? "http://localhost:19006";
const BUSINESS_APP = process.env.BUSINESS_MOBILE_URL ?? "http://localhost:19007";

// The Expo dev servers compile each screen the first time it is opened, which can take a while.
const expect = baseExpect.configure({ timeout: 60_000 });
test.use({ actionTimeout: 60_000 });

const view = { width: 390, height: 844 };

async function signIn(page: Page, url: string, phone: string, field: RegExp) {
  await page.goto(url);
  // The consumer app's tabs offer a Sign in button first; the business app shows the form at once.
  const open = page
    .getByRole("button", { name: "Sign in", exact: true })
    .filter({ visible: true })
    .first();
  const offered = await open
    .waitFor({ state: "visible", timeout: 20_000 })
    .then(() => true)
    .catch(() => false);
  if (offered) await open.click();
  await page.getByLabel(field).filter({ visible: true }).first().fill(phone);
  const seen = codeCount(phone);
  await sendCode(
    page.getByRole("button", { name: "Send code" }).filter({ visible: true }).first(),
    phone,
  );
  await page.getByLabel(/Code sent to/).fill(await codeFor(phone, seen));
  await page.getByRole("button", { name: "Sign in" }).filter({ visible: true }).first().click();
}

/**
 * Plan 5.1 in the business app (web build): a cash sale of two jars is opened from its receipt; one jar is chosen, put
 * back on the shelf, a note is written and the money is given back; the screen says to hand back the cash.
 */
test("the business app gives a jar back from a receipt", async ({ browser }) => {
  test.setTimeout(420_000);
  const salon = await seedSalon("Abeba Beauty");
  const product = await api(
    "POST",
    `/v1/orgs/${salon.orgId}/products`,
    {
      name: { en: "Shea butter", am: "የሺአ ቅቤ" },
      trackInventory: true,
      variants: [{ sku: "SHEA", priceMinor: 25000 }],
    },
    salon.token,
  );
  const variantId = product.variants[0].id as string;
  await api(
    "POST",
    `/v1/orgs/${salon.orgId}/stock/receipts`,
    { locationId: salon.locationId, variantId, quantity: 10, reason: "Opening stock" },
    salon.token,
  );
  await api(
    "POST",
    `/v1/orgs/${salon.orgId}/cash-drawer/open`,
    { locationId: salon.locationId, openingFloatMinor: 0 },
    salon.token,
  );
  const sale = await api(
    "POST",
    `/v1/orgs/${salon.orgId}/sales`,
    { locationId: salon.locationId, items: [{ variantId, quantity: 2 }] },
    salon.token,
  );
  await api(
    "POST",
    `/v1/orgs/${salon.orgId}/sales/${sale.orderId}/payment`,
    { cashTenderedMinor: 50000 },
    salon.token,
  );

  const context = await browser.newContext({
    locale: "en-US",
    timezoneId: "Africa/Addis_Ababa",
    viewport: view,
  });
  const page = await context.newPage();
  await page.waitForTimeout(31_000); // the seed signed this phone in moments ago
  await signIn(page, BUSINESS_APP, salon.phone, /Phone number or email/);
  await expect(
    page.getByText("Today", { exact: true }).filter({ visible: true }).first(),
  ).toBeVisible();

  await page.goto(`${BUSINESS_APP}/receipt/${sale.orderId}`);
  await page
    .getByRole("button", { name: "Give money back" })
    .filter({ visible: true })
    .first()
    .click();
  await expect(
    page.getByText(/Paid Br\s500, given back Br\s0, Br\s500 left/).first(),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "+ Shea butter" })
    .filter({ visible: true })
    .first()
    .click();
  await page
    .getByRole("switch", { name: "Put back on the shelf" })
    .filter({ visible: true })
    .first()
    .click();
  await page
    .getByLabel("Note for the record")
    .filter({ visible: true })
    .fill("The customer returned one jar, sealed");
  await page
    .getByRole("button", { name: /Give back Br\s250/ })
    .filter({ visible: true })
    .first()
    .click();
  await expect(page.getByText(/Given back Br\s250/).first()).toBeVisible();
  await expect(page.getByText(/Hand back Br\s250 in cash/).first()).toBeVisible();

  const products = await api(
    "GET",
    `/v1/orgs/${salon.orgId}/products?locationId=${salon.locationId}`,
    undefined,
    salon.token,
  );
  const jar = products.items[0].variants[0];
  expect(jar.onHand).toBe(9);
  await context.close();
});

/**
 * Plan 5.2 in both apps (web builds): a customer who paid a deposit asks for part of it back in the consumer app; the
 * business app shows the request in More, approves less with a note; the customer sees the answer on the booking.
 */
test("the customer asks in the consumer app and the business answers in its app", async ({
  browser,
}) => {
  test.setTimeout(600_000);
  const { salon, booked } = await seedPaidBooking("Abeba Beauty");

  const customer = await browser.newContext({
    locale: "en-US",
    timezoneId: "Africa/Addis_Ababa",
    viewport: view,
  });
  const app = await customer.newPage();
  await app.waitForTimeout(31_000);
  await signIn(app, `${MOBILE}/bookings`, booked.phone, /Phone number or email/);
  await expect(app.getByText("Abeba Beauty").filter({ visible: true }).first()).toBeVisible();
  await app.goto(`${MOBILE}/appointment/${booked.id}`);
  await app
    .getByRole("button", { name: "Ask for a refund" })
    .filter({ visible: true })
    .first()
    .click();
  await expect(app.getByText(/You paid Br\s360 online/).first()).toBeVisible();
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
  await expect(
    app.getByText(/Your request for Br\s200 is with Abeba Beauty/).first(),
  ).toBeVisible();

  const staff = await browser.newContext({
    locale: "en-US",
    timezoneId: "Africa/Addis_Ababa",
    viewport: view,
  });
  const biz = await staff.newPage();
  await biz.waitForTimeout(31_000);
  await signIn(biz, BUSINESS_APP, salon.phone, /Phone number or email/);
  await expect(
    biz.getByText("Today", { exact: true }).filter({ visible: true }).first(),
  ).toBeVisible();
  await biz.goto(`${BUSINESS_APP}/more`);
  await biz.getByText("Refund requests", { exact: true }).filter({ visible: true }).first().click();
  await expect(
    biz.getByText(/Asked for Br\s200 · A problem with the service/).first(),
  ).toBeVisible();
  await expect(biz.getByText("Hana was an hour late").first()).toBeVisible();
  await biz.getByLabel("Note to the customer").filter({ visible: true }).fill("For the delay");
  await biz
    .getByRole("button", { name: /Approve Br\s200/ })
    .filter({ visible: true })
    .first()
    .click();
  await expect(biz.getByText("No requests are waiting.").first()).toBeVisible();

  await app.reload();
  await expect(
    app.getByText(/Abeba Beauty approved Br\s200\. It is on its way back to you\./).first(),
  ).toBeVisible();
  await expect(app.getByText("They wrote: For the delay").first()).toBeVisible();
  await customer.close();
  await staff.close();
});
