import { expect as baseExpect, test } from "@playwright/test";
import { api, deskBook, laterToday, seedSalon } from "./seed.ts";
import { codeCount, codeFor } from "./support.ts";

const BUSINESS_APP = process.env.BUSINESS_MOBILE_URL ?? "http://localhost:19007";

// The Expo dev server compiles each screen the first time it is opened, which can take a while.
const expect = baseExpect.configure({ timeout: 60_000 });
test.use({ actionTimeout: 60_000 });

/**
 * Plan 4.6: the counter in the business app (web build): the cash drawer is opened from Sales, a visit is checked out
 * with a product, a tip and cash, a walk-in sale of goods is paid in cash, and the drawer closes level.
 */
test("the business app opens the drawer, checks a visit out, sells goods and closes the drawer", async ({
  browser,
}) => {
  test.setTimeout(420_000);
  const salon = await seedSalon("Abeba Beauty");
  await deskBook(salon, laterToday(), "Meron Tesfaye");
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
  await api(
    "POST",
    `/v1/orgs/${salon.orgId}/stock/receipts`,
    {
      locationId: salon.locationId,
      variantId: product.variants[0].id,
      quantity: 10,
      reason: "Opening stock",
    },
    salon.token,
  );

  const context = await browser.newContext({
    locale: "en-US",
    timezoneId: "Africa/Addis_Ababa",
    viewport: { width: 390, height: 844 },
  });
  const page = await context.newPage();
  const seen = (name: string, exact = false) =>
    page.getByText(name, { exact }).filter({ visible: true }).first();
  const press = (name: string | RegExp) =>
    page.getByRole("button", { name }).filter({ visible: true }).first();
  await page.waitForTimeout(31_000); // the seed signed this phone in moments ago
  await page.goto(BUSINESS_APP);
  await page.getByLabel(/Phone number or email/).fill(salon.phone);
  const code = codeCount(salon.phone);
  await press("Send code").click();
  await page.getByLabel(/Code sent to/).fill(await codeFor(salon.phone, code));
  await press("Sign in").click();
  await expect(seen("Meron Tesfaye")).toBeVisible();

  // Sales: the drawer is closed; open it with Br 500.
  await page.goto(`${BUSINESS_APP}/sales`);
  await seen("Cash drawer", true).click();
  await expect(seen("The drawer is closed.")).toBeVisible();
  await page.getByLabel("Starting cash (birr)").filter({ visible: true }).fill("500");
  await press("Open the drawer").click();
  await expect(seen("Should be in the drawer")).toBeVisible();

  // The visit: check out with a product and a 10 % tip, cash with change.
  await page.goto(BUSINESS_APP);
  await seen("Meron Tesfaye").click();
  await press("Check out").click();
  await expect(seen("The bill")).toBeVisible();
  await press("Add one Shea butter").click();
  await expect(seen("Shea butter × 1")).toBeVisible();
  await press("10%").click();
  await expect(page.getByLabel(/For Hana/).filter({ visible: true })).toHaveValue("180");
  await expect(press(/Take Br 2,230 in cash/)).toBeVisible();
  await page.getByLabel("Cash received (birr)").filter({ visible: true }).fill("2500");
  await expect(seen("Change to give back: Br 270")).toBeVisible();
  await press(/Take Br 2,230 in cash/).click();
  await expect(seen("Paid", true)).toBeVisible();
  await expect(seen("Receipt R0000001")).toBeVisible();
  await expect(seen("Give change", true)).toBeVisible();
  await expect(seen("Br 270", true)).toBeVisible();
  await press("Receipt").click();
  await expect(seen("Receipt R0000001")).toBeVisible();
  await expect(seen("Shea butter")).toBeVisible();

  // A walk-in sale of goods: two, paid in cash.
  await page.goto(`${BUSINESS_APP}/sales`);
  await seen("Sell", true).click();
  await press("Add one Shea butter").click();
  await press("Add one Shea butter").click();
  await press("Continue to payment").click();
  await expect(press(/Take Br 500 in cash/)).toBeVisible();
  await press(/Take Br 500 in cash/).click();
  await expect(seen("Paid", true)).toBeVisible();
  await expect(seen("Receipt R0000002")).toBeVisible();

  // The drawer: Br 500 + the visit's cash (Br 2,230 less nothing) + Br 500; counted level, closes with no difference.
  await page.goto(`${BUSINESS_APP}/cash`);
  await expect(seen("Br 3,230")).toBeVisible();
  await page.getByLabel("Cash counted (birr)").filter({ visible: true }).fill("3230");
  await press("Close the drawer").click();
  await expect(seen("No difference.")).toBeVisible();
  await context.close();
});
