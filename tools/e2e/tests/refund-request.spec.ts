import { expect, test } from "@playwright/test";
import { seedPaidBooking } from "./seed.ts";
import { codeCount, codeFor, sendCode } from "./support.ts";

test.use({ actionTimeout: 20_000 });

/**
 * Plan 5.2: a customer who paid a deposit asks the business for part of it back; the business sees the request in its
 * console, approves less than was asked with a note, and the customer sees the answer on their booking.
 */
test("a customer asks for part of a deposit back and the business approves it", async ({
  browser,
}) => {
  test.setTimeout(420_000);
  const { salon, booked } = await seedPaidBooking("Abeba Beauty");

  // The customer asks, from their booking.
  const customer = await browser.newContext({ locale: "en-US", timezoneId: "Africa/Addis_Ababa" });
  const web = await customer.newPage();
  await web.waitForTimeout(31_000); // a new sign-in code can be sent 30 seconds after the last one
  await web.goto("/en/account/bookings");
  await web.getByRole("textbox", { name: "Phone number", exact: true }).fill(booked.phone);
  const seen = codeCount(booked.phone);
  await sendCode(web.getByRole("button", { name: "Send code" }), booked.phone);
  await web.getByLabel(/Code sent to/).fill(await codeFor(booked.phone, seen));
  await web.getByRole("button", { name: "Sign in" }).click();
  await expect(web.getByRole("button", { name: "Sign out" })).toBeVisible({ timeout: 30_000 });
  await web.goto(`/en/account/bookings/${booked.id}`);
  await web.getByRole("button", { name: "Ask for a refund" }).click();
  await expect(web.getByText(/You paid Br\s360 online/)).toBeVisible();
  await web.getByLabel("How much (birr)").fill("200");
  await web.getByLabel("Tell them what happened").fill("Hana was an hour late");
  await web.getByRole("button", { name: "Send the request" }).click();
  await expect(web.getByText(/Your request for Br\s200 is with Abeba Beauty/)).toBeVisible({
    timeout: 30_000,
  });

  // The business sees it, with a count in its menu, and approves it with a note.
  const staff = await browser.newContext({ locale: "en-US", timezoneId: "Africa/Addis_Ababa" });
  const desk = await staff.newPage();
  await desk.waitForTimeout(31_000);
  await desk.goto("/en/business/sign-in");
  await desk.getByLabel("Phone number or email").fill(`0${salon.phone.slice(4)}`);
  const signIn = codeCount(salon.phone);
  await sendCode(desk.getByRole("button", { name: "Send code" }), salon.phone);
  await desk.getByLabel(/Code sent to/).fill(await codeFor(salon.phone, signIn));
  await desk.getByRole("button", { name: "Sign in" }).click();
  await desk.waitForURL((url) => !url.pathname.endsWith("/sign-in"));
  await desk.goto(`/en/business/o/${salon.orgId}/refund-requests`);
  await expect(desk.getByRole("link", { name: "Refund requests (1)" }).first()).toBeVisible();
  await expect(desk.getByText("Asked for Br 200 · A problem with the service")).toBeVisible();
  await expect(desk.getByText("Hana was an hour late")).toBeVisible();
  await desk.getByLabel("Note to the customer").fill("For the delay");
  await desk.getByRole("button", { name: "Approve Br 200" }).click();
  await expect(desk.getByText("No requests are waiting.")).toBeVisible({ timeout: 30_000 });
  await expect(desk.getByText("Approved Br 200 · For the delay")).toBeVisible();

  // The customer sees the answer.
  await web.reload();
  await expect(
    web.getByText("Abeba Beauty approved Br 200. It is on its way back to you."),
  ).toBeVisible();
  await expect(web.getByText("They wrote: For the delay")).toBeVisible();
  await customer.close();
  await staff.close();
});
