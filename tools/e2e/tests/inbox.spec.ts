import { expect, test } from "@playwright/test";
import { bookAsCustomer, firstFreeStart, seedSalon } from "./seed.ts";
import { codeCount, codeFor, sendCode } from "./support.ts";

test.use({ actionTimeout: 20_000 });

/**
 * Plan step 8.4, the in-app inbox: a customer's booking confirmation is in the inbox with a count on the bell, opening
 * it marks it read and leads to the booking, and a message can be removed.
 */
test("a customer finds the booking confirmation in the inbox, opens it and removes it", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const salon = await seedSalon("Abeba Beauty");
  const day = (n: number) =>
    new Date(Date.now() + (3 + n * 24) * 3600_000).toISOString().slice(0, 10);
  // A range: the salon is closed on Sundays, so one day can have no times.
  const booked = await bookAsCustomer(salon, await firstFreeStart(salon, day(7), day(9)), "Meron");

  const context = await browser.newContext({ locale: "en-US", timezoneId: "Africa/Addis_Ababa" });
  const web = await context.newPage();
  await web.waitForTimeout(31_000); // a new sign-in code can be sent 30 seconds after the last one
  await web.goto("/en/account/inbox");
  await expect(web.getByText("Sign in to read your messages.")).toBeVisible();
  await web.getByRole("textbox", { name: "Phone number", exact: true }).fill(booked.phone);
  const seen = codeCount(booked.phone);
  await sendCode(web.getByRole("button", { name: "Send code" }), booked.phone);
  await web.getByLabel(/Code sent to/).fill(await codeFor(booked.phone, seen));
  await web.getByRole("button", { name: "Sign in" }).click();
  await expect(web.getByRole("link", { name: "Choose how you are reminded" })).toBeVisible({
    timeout: 30_000,
  });

  // The confirmation arrives a moment after the booking; the bell counts it.
  const confirmation = web.getByRole("heading", { name: /Abeba Beauty · booking/ });
  await expect(async () => {
    await web.goto("/en/account/inbox");
    await expect(confirmation).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 60_000 });
  await expect(web.getByText(/is confirmed for/)).toBeVisible();
  await expect(web.getByRole("link", { name: "Inbox, 1 unread" })).toBeVisible();

  // Opening it marks it read (the count goes) and leads to the booking.
  await web.getByRole("link", { name: "Open" }).click();
  await expect(web).toHaveURL(new RegExp(`/en/account/bookings/${booked.id}`));
  await web.goto("/en/account/inbox");
  await expect(web.getByRole("link", { name: "Inbox", exact: true })).toBeVisible();
  await expect(web.getByRole("button", { name: "Mark as read" })).toHaveCount(0);

  // Removing it empties the inbox, and it stays removed after a reload.
  await web.getByRole("button", { name: "Remove this message from your inbox" }).click();
  await expect(web.getByText("No messages yet")).toBeVisible();
  // The change is saved in the background: after a reload (tried until it has been) the item is gone for good.
  await expect(async () => {
    await web.reload();
    await expect(web.getByText("No messages yet")).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 30_000 });
});
