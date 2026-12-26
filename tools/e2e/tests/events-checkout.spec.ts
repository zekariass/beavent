import { expect as baseExpect, test, type Page } from "@playwright/test";
import { api, query } from "./seed.ts";
import { seedPublishedEvent, signUp, WEB } from "./events-support.ts";
import { codeCount, codeFor, newPhone, phoneEnding, sendCode } from "./support.ts";

// The web app answers each price check through the server: give a busy dev machine time.
const expect = baseExpect.configure({ timeout: 30_000 });

/** Fills the guest's name and phone, asks for the code, and types it (the order is then ready to place). */
async function guestDetails(page: Page, name: string, phone: string) {
  await page.getByLabel("Your name").fill(name);
  await page.getByRole("textbox", { name: "Phone number", exact: true }).fill(phone);
  const seen = codeCount(phone);
  await sendCode(page.getByRole("button", { name: "Send code" }), phone);
  await page.getByLabel(/Code sent to/).fill(await codeFor(phone, seen));
}

/**
 * Plan 6.8 (web checkout): a guest picks tickets, sees the all-in price from the price endpoint, proves their phone
 * with a code, pays on the provider's page (ArifPay's stub; a number ending 0001 pays) and lands on their order, which
 * keeps its key in the browser: never in the address, and not in another browser.
 */
test("a guest buys tickets by phone, pays on the provider's page and finds the order again", async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const event = await seedPublishedEvent(
    "Courtyard Jazz",
    [{ name: "General", priceMinor: 50_000, quantity: 100 }],
    { buyerFeeBps: 400 },
  );
  const context = await browser.newContext({ locale: "en-US", timezoneId: "Africa/Addis_Ababa" });
  const page = await context.newPage();
  await page.goto(`${WEB}${event.path()}`);
  await expect(page.getByRole("heading", { name: "Tickets", level: 2 })).toBeVisible();

  // The price on the row is the price that is paid: Br 500 plus a 4 % fee with VAT.
  await expect(page.getByText("Br 523", { exact: true })).toBeVisible();
  await expect(page.getByText("includes Br 23 fee")).toBeVisible();
  await expect(page.getByText("Choose how many tickets you want.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue" })).toHaveCount(0);

  await page.getByRole("button", { name: "More: General" }).click();
  await page.getByRole("button", { name: "More: General" }).click();
  await expect(page.getByText("2 tickets · Br 1,046")).toBeVisible();
  await expect(page.getByText("2 × General")).toBeVisible();
  await expect(page.getByText("The total is final: fees and tax are included.")).toBeVisible();
  await page.getByRole("button", { name: "Fewer: General" }).click();
  await expect(page.getByText("1 ticket · Br 523")).toBeVisible();
  await page.getByRole("button", { name: "More: General" }).click();
  await page.getByRole("button", { name: "Continue" }).click();

  // Details: a guest by phone, with a code.
  const phone = phoneEnding("0001");
  await expect(page.getByRole("heading", { name: "Your details" })).toBeVisible();
  const pay = page.getByRole("button", { name: "Pay Br 1,046" });
  await expect(pay).toBeDisabled();
  await guestDetails(page, "Meron Tesfaye", phone);
  await expect(pay).toBeEnabled();
  await pay.click();

  // The provider's page, then back on the order.
  await page.waitForURL(/\/pay\//);
  await page.getByRole("button", { name: "Pay", exact: true }).click();
  await page.waitForURL(/\/en\/tickets\/order\/[0-9a-f-]{36}\?result=success/);
  const orderPath = new URL(page.url()).pathname;
  await expect(page.getByRole("status").first()).toHaveText("You're going", { timeout: 40_000 });
  await expect(page.getByText(/Order [A-Z0-9-]+/)).toBeVisible();
  await expect(page.getByText("2 × General")).toBeVisible();
  await expect(page.getByText("Br 1,046 · Paid")).toBeVisible();
  await expect(
    page.getByText(/Your order is confirmed\. We sent your tickets by text message/),
  ).toBeVisible();

  // The key is in an httpOnly cookie, not in the address or the page.
  const cookie = (await context.cookies()).find((c) => c.name.startsWith("bv_eo_"));
  expect(cookie?.httpOnly).toBe(true);
  expect(page.url()).not.toContain(cookie!.value);
  expect(await page.content()).not.toContain(cookie!.value);

  // The same browser opens it again; another browser cannot.
  await page.goto(`${WEB}${orderPath}`);
  await expect(page.getByRole("status").first()).toHaveText("You're going");
  const other = await (await browser.newContext({ locale: "en-US" })).newPage();
  await other.goto(`${WEB}${orderPath}`);
  await expect(other.getByRole("heading", { name: "We can't open this order" })).toBeVisible();
  await expect(other.getByRole("textbox", { name: "Phone number", exact: true })).toBeVisible();
});

/**
 * A free order is confirmed at once. Bought as a guest and then signed in, the person is offered to claim guest orders
 * with a code to the number they bought with; afterwards the order opens from the account, not the browser's key.
 */
test("a free order confirms at once, and guest orders are claimed after signing in", async ({
  browser,
}) => {
  test.setTimeout(400_000);
  const event = await seedPublishedEvent("Open Mic", [
    { name: "Entry", pricing: "FREE", quantity: 50 },
  ]);
  const context = await browser.newContext({ locale: "en-US", timezoneId: "Africa/Addis_Ababa" });
  const page = await context.newPage();
  const phone = newPhone();
  await page.goto(`${WEB}${event.path()}`);
  // The only ticket type is free: one is chosen already.
  await expect(page.getByText("1 ticket · Free")).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();
  await guestDetails(page, "Abel Girma", phone);
  await page.getByRole("button", { name: "Get free tickets" }).click();
  await page.waitForURL(/\/en\/tickets\/order\/[0-9a-f-]{36}$/);
  const orderPath = new URL(page.url()).pathname;
  await expect(page.getByRole("status").first()).toHaveText("You're going");
  await expect(page.getByText("1 × Entry")).toBeVisible();
  await expect(page.getByText("Free", { exact: true })).toHaveCount(2);
  await expect(page.getByRole("link", { name: "See the event" })).toBeVisible();

  // Signing in inline, with the same number (a new code may be asked for 30 seconds after the last one).
  await page.waitForTimeout(31_000);
  await page.getByRole("button", { name: "Sign in to keep your orders in your account" }).click();
  await page.getByRole("textbox", { name: "Phone number", exact: true }).fill(phone);
  const seen = codeCount(phone);
  await sendCode(page.getByRole("button", { name: "Send code" }), phone);
  await page.getByLabel(/Code sent to/).fill(await codeFor(phone, seen));
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByLabel("Given name").fill("Abel");
  await page.getByRole("button", { name: "Continue" }).click();

  // The offer to claim, and the claim.
  await expect(
    page.getByText(/You bought tickets on this device without signing in/),
  ).toBeVisible();
  await page.getByRole("button", { name: "Add my guest tickets" }).click();
  await page.waitForTimeout(31_000);
  await page.getByLabel("Phone number you bought with").fill(phone);
  const seenClaim = codeCount(phone);
  await sendCode(page.getByRole("button", { name: "Send code" }), phone);
  await page.getByLabel(/Code sent to/).fill(await codeFor(phone, seenClaim));
  await page.getByRole("button", { name: "Add to my account" }).click();
  await expect(page.getByText("1 order was added to your account.")).toBeVisible();

  // The browser's key is gone; the order opens from the account.
  expect((await context.cookies()).some((c) => c.name.startsWith("bv_eo_"))).toBe(false);
  await page.goto(`${WEB}${orderPath}`);
  await expect(page.getByRole("status").first()).toHaveText("You're going");
  await expect(page.getByText(/You bought this without an account/)).toHaveCount(0);
  const mine = query(
    `select count(*) from commerce.orders where id = '${orderPath.split("/").pop()}' and buyer_user_id is not null`,
  );
  expect(mine[0]).toBe("1");
});

/**
 * Every state of the list and the order: sold out and not yet on sale have no stepper; a paid order waits for payment
 * with the reservation's countdown and can be let go of, which puts the tickets back on sale; the quote's promo and
 * limits answer in words.
 */
test("sold out and not-yet tickets cannot be chosen; an unpaid order counts down and can be cancelled", async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const event = await seedPublishedEvent("Late Night", [
    { name: "General", priceMinor: 30_000, quantity: 10, maxPerOrder: 3 },
    { name: "Last one", pricing: "FREE", quantity: 1 },
    {
      name: "Second release",
      priceMinor: 40_000,
      quantity: 10,
      salesStartAt: new Date(Date.now() + 10 * 86_400_000).toISOString(),
    },
  ]);
  // Someone takes the last free ticket.
  const buyer = await signUp();
  const listed = (await api(
    "GET",
    `/v1/public/events/${event.salon.orgSlug}/${event.slug}/tickets`,
  )) as { occurrenceId: string };
  await api(
    "POST",
    "/v1/me/event-orders",
    {
      organizerSlug: event.salon.orgSlug,
      eventSlug: event.slug,
      occurrenceId: listed.occurrenceId,
      items: [{ ticketTypeId: event.types["Last one"], quantity: 1 }],
    },
    buyer.token,
  );

  const page = await (
    await browser.newContext({ locale: "en-US", timezoneId: "Africa/Addis_Ababa" })
  ).newPage();
  await page.goto(`${WEB}${event.path()}`);
  await expect(page.getByText("Sold out")).toBeVisible();
  await expect(page.getByText(/On sale from/)).toBeVisible();
  await expect(page.getByRole("button", { name: "More: Last one" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "More: Second release" })).toHaveCount(0);

  // The limit of three in one order: the fourth tap does nothing.
  const more = page.getByRole("button", { name: "More: General" });
  for (let i = 0; i < 3; i += 1) await more.click();
  await expect(more).toBeDisabled();
  await expect(page.getByText("3 tickets · Br 900")).toBeVisible();

  // A code that means nothing is told so.
  await page.getByRole("button", { name: "Have a promo or access code?" }).click();
  await page.getByLabel("Promo or access code").fill("NOSUCHCODE");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByText("That code isn't valid for this event.")).toBeVisible();

  // Pay later: the order is kept, counts down, and can be cancelled.
  await page.getByRole("button", { name: "Continue" }).click();
  await guestDetails(page, "Selam Bekele", phoneEnding("0003"));
  await page.getByRole("button", { name: "Pay Br 900" }).click();
  await page.waitForURL(/\/pay\//);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.waitForURL(/\/en\/tickets\/order\/[0-9a-f-]{36}\?result=cancel/);
  await expect(page.getByRole("status").first()).toHaveText("Payment cancelled");
  await expect(page.getByText(/Tickets kept for 1[0-5]:\d\d/)).toBeVisible();
  await page.getByRole("button", { name: "Cancel order" }).click();
  await page.getByRole("button", { name: "Yes, cancel the order" }).click();
  await expect(page.getByRole("status").first()).toHaveText("This order is cancelled");
  await expect(page.getByRole("link", { name: "Choose tickets again" })).toBeVisible();

  // The tickets are back on sale: all ten are on offer again.
  const after = (await api(
    "GET",
    `/v1/public/events/${event.salon.orgSlug}/${event.slug}/tickets`,
  )) as { items: { id: string; left?: number }[] };
  expect(after.items.find((x) => x.id === event.types["General"])?.left).toBe(10);
});
