import { expect as baseExpect, test, type Page } from "@playwright/test";
import { seedPublishedEvent } from "./events-support.ts";
import { namedBuyer, payOrder, placeOrder } from "./ops-support.ts";
import { codeCount, codeFor, sendCode } from "./support.ts";

const expect = baseExpect.configure({ timeout: 60_000 });
const WEB = process.env.WEB_URL ?? "http://localhost:3000";

async function webSignIn(page: Page, signInUrl: string, phone: string, typed: string) {
  await page.goto(signInUrl);
  await page.getByLabel(/Phone number or/).fill(typed);
  const seen = codeCount(phone);
  await sendCode(page.getByRole("button", { name: "Send code" }), phone);
  await page.getByLabel(/Code sent to/).fill(await codeFor(phone, seen));
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => !url.pathname.endsWith("/sign-in"));
}

/**
 * Plan step 6.6: an organizer sees how an event sells and who is coming, pauses and resumes sales, takes one ticket
 * back, and cancels (every ticket is taken back and everyone who paid is refunded).
 */
test("an organizer sees sales and attendees, pauses, takes a ticket back and cancels", async ({
  browser,
}) => {
  test.setTimeout(600_000);
  const event = await seedPublishedEvent("Courtyard Jazz", [
    { name: "General", priceMinor: 50_000, quantity: 50 },
    { name: "Student", pricing: "FREE", quantity: 10 },
  ]);
  const hana = await namedBuyer("Hana");
  const paid = await placeOrder(event, hana.token, [{ name: "General", quantity: 2 }]);
  await payOrder(paid.id, hana.token);
  const meron = await namedBuyer("Meron");
  await placeOrder(event, meron.token, [{ name: "Student", quantity: 1 }]);

  const salon = event.salon;
  const page = await (await browser.newContext({ locale: "en-US" })).newPage();
  await page.waitForTimeout(31_000);
  await webSignIn(page, `${WEB}/en/business/sign-in`, salon.phone, `0${salon.phone.slice(4)}`);
  const base = `${WEB}/en/business/o/${salon.orgId}/events/${event.eventId}`;

  // An event on sale opens on its numbers.
  await page.goto(base);
  await expect(page.getByRole("link", { name: "Sales", exact: true })).toHaveAttribute(
    "aria-current",
    "step",
  );
  await expect(page.getByText("3 tickets sold in 2 orders")).toBeVisible();
  await expect(page.getByText("Paid by buyers", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("You keep", { exact: true })).toBeVisible();

  // Who is coming: three tickets, a search, a filter.
  await page.getByRole("link", { name: "Attendees", exact: true }).click();
  await expect(page.getByText("Tickets: 3")).toBeVisible();
  await expect(page.getByText("Hana").first()).toBeVisible();
  await page.getByLabel("Search by name, serial, order or phone").fill("meron");
  await page.getByRole("button", { name: "Show" }).click();
  await expect(page.getByText("Tickets: 1")).toBeVisible();
  await page.getByRole("link", { name: "Clear" }).click();
  await expect(page.getByText("Tickets: 3")).toBeVisible();

  // The list needs a fresh code to download.
  await page.waitForTimeout(31_000); // a second code for one person needs half a minute between
  await page.getByText("Download the list").click();
  await page.getByRole("button", { name: "Send me a code" }).click();
  await expect(page.getByText(/We sent a code to/)).toBeVisible();
  const downloading = page.waitForEvent("download");
  await page
    .getByLabel("Code", { exact: true })
    .fill(await codeFor(salon.phone, codeCount(salon.phone) - 1));
  await page.getByRole("button", { name: "Download", exact: true }).click();
  const file = await downloading;
  expect(file.suggestedFilename()).toContain("attendees-");

  // One ticket is taken back, with a reason.
  await page.goto(`${base}?step=attendees`);
  await page.getByText("Take back").first().click();
  await page.getByLabel("Why (kept in the record)").first().fill("Comp ticket given twice");
  // Taking a ticket back cannot be undone: the form asks for a fresh code first, then sends the same reason again.
  await page.waitForTimeout(31_000);
  let seen = codeCount(salon.phone);
  await page.getByRole("button", { name: "Take this ticket back" }).first().click();
  await expect(page.getByText(/We sent a code to/)).toBeVisible();
  await page.getByLabel("Code", { exact: true }).fill("000000"); // a wrong code is said so and nothing is taken back
  await page.getByRole("button", { name: "Take this ticket back" }).first().click();
  await expect(page.getByRole("alert").filter({ hasText: /\S/ }).first()).toBeVisible();
  await page.getByLabel("Code", { exact: true }).fill(await codeFor(salon.phone, seen));
  await page.getByRole("button", { name: "Take this ticket back" }).first().click();
  // The row turns into "Taken back" with the reason.
  await expect(page.getByText("Comp ticket given twice")).toBeVisible();
  await page.goto(`${base}?step=attendees&status=VOID`);
  await expect(page.getByText("Tickets: 1")).toBeVisible();
  await expect(page.getByText("Comp ticket given twice")).toBeVisible();

  // Pause and resume.
  await page.goto(`${base}?step=manage`);
  await page.getByRole("button", { name: "Pause sales" }).click();
  await expect(page.getByText("Sales are paused.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Sales are paused" })).toBeVisible();
  await page.getByRole("button", { name: "Resume sales" }).click();
  await expect(page.getByText("Sales are on again.")).toBeVisible();

  // Cancelling says what it will do first, then does it: the reason is written, then the question is asked.
  await page.getByLabel("Why (holders can read it)").last().fill("The band is ill");
  await page.getByRole("button", { name: "Cancel…" }).click();
  await expect(page.getByText(/tickets will be taken back and/)).toBeVisible();
  await page.getByRole("button", { name: "Keep it" }).click();
  await expect(page.getByRole("button", { name: "Cancel…" })).toBeVisible();
  await page.getByRole("button", { name: "Cancel…" }).click();
  // The cancellation asks for a fresh code (one covers the refunds it starts), then sends the same request again.
  await page.waitForTimeout(31_000);
  seen = codeCount(salon.phone);
  await page.getByRole("button", { name: "Yes, cancel and refund" }).click();
  await expect(page.getByText(/We sent a code to/)).toBeVisible();
  await page.getByLabel("Code", { exact: true }).fill(await codeFor(salon.phone, seen));
  await page.getByRole("button", { name: "Yes, cancel and refund" }).click();
  await expect(page.getByText("This event is cancelled.")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("The band is ill")).toBeVisible();
  await expect(page.getByText(/1 of 1 orders refunded/)).toBeVisible({ timeout: 60_000 });
  await page.goto(`${base}?step=attendees&status=CANCELLED`);
  await expect(page.getByText("Tickets: 2")).toBeVisible();
});
