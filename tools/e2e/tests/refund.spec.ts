import { expect, test } from "@playwright/test";
import { api, seedSalon } from "./seed.ts";
import { codeCount, codeFor, sendCode } from "./support.ts";

test.use({ actionTimeout: 20_000 });

/**
 * Plan 5.1: a walk-in sale of two jars of oil is paid in cash; the business gives one back from the receipt page:
 * it chooses the item, puts it back on the shelf, writes a note and gives the money back. The page says to hand back the
 * cash, the drawer holds less and the jar is back in stock.
 */
test("a jar from a cash sale is given back, the cash leaves the drawer and the jar is back in stock", async ({
  browser,
}) => {
  test.setTimeout(300_000);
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

  const context = await browser.newContext({ locale: "en-US", timezoneId: "Africa/Addis_Ababa" });
  const desk = await context.newPage();
  await desk.waitForTimeout(31_000); // a new sign-in code can be sent 30 seconds after the last one
  await desk.goto("/en/business/sign-in");
  await desk.getByLabel("Phone number or email").fill(`0${salon.phone.slice(4)}`);
  const signIn = codeCount(salon.phone);
  await sendCode(desk.getByRole("button", { name: "Send code" }), salon.phone);
  await desk.getByLabel(/Code sent to/).fill(await codeFor(salon.phone, signIn));
  await desk.getByRole("button", { name: "Sign in" }).click();
  await desk.waitForURL((url) => !url.pathname.endsWith("/sign-in"));

  // From the receipt to the refund page.
  const base = `/en/business/o/${salon.orgId}`;
  await desk.goto(`${base}/receipts/${sale.orderId}`);
  await desk.getByRole("link", { name: "Give money back" }).click();
  await expect(desk.getByRole("heading", { name: "Give money back", level: 1 })).toBeVisible();
  await expect(desk.getByText(/Paid Br\s500, given back Br\s0, Br\s500 left/)).toBeVisible();

  await desk.getByRole("button", { name: "+ Shea butter" }).click();
  await desk.getByLabel("Put back on the shelf").check();
  await expect(desk.getByRole("button", { name: "Give back Br 250" })).toBeDisabled(); // a note is needed
  await desk.getByLabel("Note for the record").fill("The customer returned one jar, sealed");
  await desk.getByRole("button", { name: "Give back Br 250" }).click();
  await expect(desk.getByRole("status").first()).toContainText("Given back Br 250.");
  await expect(desk.getByText("Hand back Br 250 in cash.")).toBeVisible();

  // The drawer holds less, and the jar is back on the shelf.
  await desk.goto(`${base}/cash`);
  await expect(desk.getByText("Br 250").first()).toBeVisible();
  await desk.goto(`${base}/products`);
  await expect(desk.getByText("9 in stock")).toBeVisible();
  await desk.goto(`${base}/refund/${sale.orderId}`);
  await expect(desk.getByText("Paid · The customer asked")).toBeVisible();
  await context.close();
});
