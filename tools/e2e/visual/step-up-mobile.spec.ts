import { expect as baseExpect, test, type Page } from "@playwright/test";
import { api, seedSalon } from "../tests/seed.ts";
import { codeCount, codeFor, sendCode } from "../tests/support.ts";

const BUSINESS_APP = process.env.BUSINESS_MOBILE_URL ?? "http://localhost:19007";
const expect = baseExpect.configure({ timeout: 60_000 });
test.use({ actionTimeout: 60_000 });

const LOOKS = [
  { language: "en", appearance: "light", size: { width: 390, height: 844 } },
  { language: "am", appearance: "dark", size: { width: 390, height: 844 } },
  { language: "en", appearance: "dark", size: { width: 1280, height: 800 } },
] as const;

async function shot(page: Page, name: string) {
  await page.waitForTimeout(500);
  await page.screenshot({ path: `test-results/visual/${name}.png`, fullPage: true });
}

/**
 * SEC-06 in the business app (web build): a refund above Br 5,000 asks for a fresh one-time code in a sheet. Shows the
 * sheet with the code sent, a wrong code, and the refund going through with the right one. Needs the API started with a
 * short resend window (BEAVENT_AUTH_OTP_RESEND_AFTER=1s) and room for several codes per phone.
 */
test("business app · a large refund asks for a code in a sheet", async ({ browser }) => {
  test.setTimeout(900_000);
  const salon = await seedSalon("Abeba Beauty");
  const product = await api(
    "POST",
    `/v1/orgs/${salon.orgId}/products`,
    {
      name: { en: "Gold frame", am: "የወርቅ ክፈፍ" },
      trackInventory: true,
      variants: [{ sku: "GOLD", priceMinor: 700_000 }],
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
    { locationId: salon.locationId, items: [{ variantId, quantity: 4 }] },
    salon.token,
  );
  await api(
    "POST",
    `/v1/orgs/${salon.orgId}/sales/${sale.orderId}/payment`,
    { cashTenderedMinor: 2_800_000 },
    salon.token,
  );

  const context = await browser.newContext({ timezoneId: "Africa/Addis_Ababa" });
  const page = await context.newPage();
  await page.setViewportSize(LOOKS[0].size);
  await page.goto(BUSINESS_APP);
  await page
    .getByLabel(/Phone number or email|ስልክ ቁጥር/)
    .filter({ visible: true })
    .first()
    .fill(salon.phone);
  let seen = codeCount(salon.phone);
  await sendCode(
    page.getByRole("button", { name: "Send code" }).filter({ visible: true }).first(),
    salon.phone,
  );
  await page.getByLabel(/Code sent to/).fill(await codeFor(salon.phone, seen));
  await page.getByRole("button", { name: "Sign in" }).filter({ visible: true }).first().click();
  await expect(
    page.getByText("Today", { exact: true }).filter({ visible: true }).first(),
  ).toBeVisible();

  for (const look of LOOKS) {
    await page.evaluate(
      ([language, appearance]) =>
        localStorage.setItem("beavent.preferences", JSON.stringify({ language, appearance })),
      [look.language, look.appearance],
    );
    await page.setViewportSize(look.size);
    await page.goto(`${BUSINESS_APP}/refund/${sale.orderId}`);
    await page.getByRole("button", { name: /^\+ / }).filter({ visible: true }).first().click();
    await page
      .getByLabel(/Note for the record|ለመዝገብ/)
      .filter({ visible: true })
      .first()
      .fill("Cannot come");
    await shot(page, `stepup-app-ready-${look.language}-${look.appearance}-${look.size.width}`);
    // The primary button is the last button before the sheet; its label starts with "Give back" / is Amharic.
    await page
      .getByRole("button", { name: /Give back Br|መልስ/ })
      .filter({ visible: true })
      .last()
      .click();
    await expect(page.getByText(/We sent a code to|ኮድ ወደ/).first()).toBeVisible();
    await shot(page, `stepup-app-sheet-${look.language}-${look.appearance}-${look.size.width}`);
    await page
      .getByLabel(/^Code$|^ኮድ$/)
      .filter({ visible: true })
      .first()
      .fill("000000");
    await page
      .getByRole("button", { name: /^Confirm$|^አረጋግጥ$/ })
      .filter({ visible: true })
      .first()
      .click();
    await expect(page.getByText(/wrong or has expired|የተሳሳተ/).first()).toBeVisible();
    await shot(page, `stepup-app-wrong-${look.language}-${look.appearance}-${look.size.width}`);
  }

  // The right code: the sheet closes and the same request goes through.
  await page.evaluate(() =>
    localStorage.setItem(
      "beavent.preferences",
      JSON.stringify({ language: "en", appearance: "light" }),
    ),
  );
  await page.setViewportSize(LOOKS[0].size);
  await page.goto(`${BUSINESS_APP}/refund/${sale.orderId}`);
  await page.getByRole("button", { name: /^\+ / }).filter({ visible: true }).first().click();
  await page
    .getByLabel("Note for the record")
    .filter({ visible: true })
    .first()
    .fill("Cannot come");
  seen = codeCount(salon.phone);
  await page
    .getByRole("button", { name: /Give back Br/ })
    .filter({ visible: true })
    .last()
    .click();
  await expect(page.getByText(/We sent a code to/).first()).toBeVisible();
  await page
    .getByLabel(/^Code$/)
    .filter({ visible: true })
    .first()
    .fill(await codeFor(salon.phone, seen));
  await page
    .getByRole("button", { name: /^Confirm$/ })
    .filter({ visible: true })
    .first()
    .click();
  await expect(page.getByText(/Given back Br/).first()).toBeVisible();
  await shot(page, "stepup-app-done-en-light-390");
  await context.close();
});
