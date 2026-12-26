import { expect, test } from "@playwright/test";
import { chooseLaterTime } from "./mobile-support.ts";
import { seedSalon } from "./seed.ts";
import { codeCount, codeFor, newPhone, sendCode } from "./support.ts";

const MOBILE = process.env.MOBILE_URL ?? "http://localhost:19006";

/** Plan step 2.4 in the consumer app (web build): book from a place, sign in on the way, see it, move it, cancel it. */
test("the consumer app books, shows, moves and cancels an appointment", async ({ browser }) => {
  const salon = await seedSalon("Abeba Beauty");
  const context = await browser.newContext({
    locale: "en-US",
    timezoneId: "Africa/Addis_Ababa",
    viewport: { width: 390, height: 844 },
  });
  const page = await context.newPage();
  await page.goto(`${MOBILE}/b/${salon.orgSlug}/${salon.locationSlug}`);
  await page.getByRole("button", { name: "Book now" }).click();

  await expect(page.getByText("Choose services")).toBeVisible();
  await page.getByRole("checkbox", { name: "Add Box braids" }).click();
  await page.getByRole("button", { name: "Continue" }).click();

  await expect(page.getByText("Choose a time")).toBeVisible();
  await chooseLaterTime(page);
  await page.getByRole("button", { name: "Continue" }).click();

  await expect(page.getByText("Review and book")).toBeVisible();
  await expect(page.getByText(/Free cancellation until/).filter({ visible: true })).toBeVisible();
  const phone = newPhone();
  await page.getByLabel(/Phone number or email/).fill(phone);
  const seen = codeCount(phone);
  await sendCode(page.getByRole("button", { name: "Send code" }), phone);
  await page.getByLabel(/Code sent to/).fill(await codeFor(phone, seen));
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("What should we call you?")).toBeVisible();
  await page.getByLabel("Given name").fill("Meron");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Book", exact: true }).click();

  await expect(page.getByText("You're booked")).toBeVisible();
  // The confirmation closes onto the venue screen (which also names the service) before Bookings opens: wait for the
  // Bookings list itself before tapping the row.
  await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/v1/me/appointments") && r.ok()),
    page.getByRole("button", { name: "See my bookings" }).click(),
  ]);
  await expect(page).toHaveURL(/\/bookings$/);
  // Screens under the tab stay mounted (hidden); act on what is visible.
  const row = page.getByText("Box braids").filter({ visible: true }).first();
  await expect(row).toBeVisible();
  await row.click();

  await expect(page.getByText(/Free cancellation until/).filter({ visible: true })).toBeVisible();
  await page.getByRole("button", { name: "Reschedule" }).filter({ visible: true }).click();
  // Another day late in the week (moving inside the free-cancellation window would end online changes).
  await chooseLaterTime(page, 1);
  // "Continue" asks whether to move it; the sheet has the button that does.
  await page.getByRole("button", { name: "Continue" }).filter({ visible: true }).click();
  await expect(page.getByText("Move your booking?").filter({ visible: true })).toBeVisible();
  await page.getByRole("button", { name: "Confirm new time" }).filter({ visible: true }).click();
  await expect(page.getByText("Your booking is moved").filter({ visible: true })).toBeVisible();
  await page.getByRole("button", { name: "Appointment" }).filter({ visible: true }).click();
  await expect(
    page.getByRole("button", { name: "Reschedule" }).filter({ visible: true }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Cancel booking" }).filter({ visible: true }).click();
  await expect(page.getByText("You won't be charged.").filter({ visible: true })).toBeVisible();
  await page
    .getByRole("button", { name: "Cancel booking" })
    .filter({ visible: true })
    .last()
    .click();
  await expect(
    page.getByText("Your booking is cancelled.").filter({ visible: true }),
  ).toBeVisible();
  await context.close();
});
