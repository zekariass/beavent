import { expect, test, type Page } from "@playwright/test";
import { seedSalon } from "./seed.ts";
import { codeCount, codeFor, sendCode, uniqueTag } from "./support.ts";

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

/** A date a few weeks ahead, as the date input wants it. */
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

/**
 * Plan step 6.1 (slice 2): an organizer writes an event in the console, one step at a time, and sends it; a new
 * organizer's first event waits for review.
 */
test("an organizer writes an event step by step and sends it for review", async ({ browser }) => {
  test.setTimeout(300_000);
  const salon = await seedSalon(`Gigs ${uniqueTag()}`);
  const page = await (await browser.newContext({ locale: "en-US" })).newPage();
  await page.waitForTimeout(31_000);
  await webSignIn(page, `${WEB}/en/business/sign-in`, salon.phone, `0${salon.phone.slice(4)}`);

  // Nothing yet: the three tabs and the empty state.
  await page.goto(`${WEB}/en/business/o/${salon.orgId}/events`);
  await expect(page.getByRole("heading", { name: "Events", level: 1 })).toBeVisible();
  await expect(page.getByText("No upcoming events.")).toBeVisible();

  // A draft needs a title, a category and how it runs.
  await page.getByRole("link", { name: "Create event" }).click();
  await page.getByRole("textbox", { name: /^Title/ }).fill("Jazz at the courtyard");
  // English, music and one date are chosen already.
  await expect(page.getByRole("radio", { name: "English" })).toBeChecked();
  await expect(page.getByRole("radio", { name: "Music" })).toBeChecked();
  await page.getByRole("button", { name: "Create and continue" }).click();
  await expect(
    page.getByRole("heading", { name: "Jazz at the courtyard", level: 1 }),
  ).toBeVisible();

  // Details in English.
  await page.getByLabel("Summary (up to 280 characters)").first().fill("An evening of live jazz.");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();

  // Date and time.
  await page.getByRole("link", { name: "Date and time" }).click();
  await page.getByLabel("Start date").fill(inDays(30));
  await page.getByLabel("Start time").fill("19:00");
  await page.getByLabel("End time").fill("22:30");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();

  // A place: one of the organization's own.
  await page.getByRole("link", { name: "Place", exact: true }).click();
  await page.getByLabel("Where is it?").selectOption("own");
  await page.getByRole("combobox", { name: "Place", exact: true }).selectOption({ label: "Bole" });
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();

  // Tickets: one paid type with a quantity; it shows in the list with its price and how many there are.
  await page.getByRole("link", { name: "Tickets", exact: true }).click();
  await expect(page.getByText("No ticket types yet.")).toBeVisible();
  await page.getByRole("link", { name: "Add a ticket type" }).click();
  // (A ticket type with sales phases has a second name field per phase: the first is the ticket's own.)
  await page.getByLabel("Name (English)").first().fill("Regular");
  await page.getByLabel("Price (Birr)", { exact: true }).fill("150");
  await page.getByLabel("How many on each date (empty for no limit)").fill("100");
  await page.getByRole("button", { name: "Save ticket type" }).click();
  const regular = page
    .getByRole("row")
    .filter({ has: page.getByRole("link", { name: "Regular" }) });
  await expect(regular).toContainText("100");
  await expect(regular).toContainText("150");

  // Page content: one question and one link.
  await page.getByRole("link", { name: "Page content" }).click();
  await page.getByLabel("Question (English)").fill("Can I bring a child?");
  await page.getByLabel("Answer (English)").fill("Yes, until 20:00.");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();

  // Review: everything required is met; the first event goes to staff.
  await page.getByRole("link", { name: "Review and publish" }).click();
  await expect(page.getByText("Ready to publish.")).toBeVisible();
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.getByText("Waiting for review.")).toBeVisible();

  // It is in the drafts tab (waiting for review), and can be taken back to edit.
  await page.goto(`${WEB}/en/business/o/${salon.orgId}/events?tab=DRAFTS`);
  await expect(page.getByText("Jazz at the courtyard")).toBeVisible();
  await expect(page.getByText("Waiting for review")).toBeVisible();
});

/** Plan step 6.2: an organizer makes a repeating event; every date of the pattern is made when it is saved. */
test("an organizer sets a weekly pattern and sees the dates it made", async ({ browser }) => {
  test.setTimeout(300_000);
  const salon = await seedSalon(`Weekly ${uniqueTag()}`);
  const page = await (await browser.newContext({ locale: "en-US" })).newPage();
  await page.waitForTimeout(31_000);
  await webSignIn(page, `${WEB}/en/business/sign-in`, salon.phone, `0${salon.phone.slice(4)}`);

  await page.goto(`${WEB}/en/business/o/${salon.orgId}/events/new`);
  await page.getByRole("textbox", { name: /^Title/ }).fill("Tuesday jazz");
  await expect(page.getByRole("radio", { name: "English" })).toBeChecked();
  await expect(page.getByRole("radio", { name: "Music" })).toBeChecked();
  await page.getByRole("radio", { name: /^Repeats on a pattern/ }).check();
  await page.getByRole("button", { name: "Create and continue" }).click();
  await expect(page.getByRole("heading", { name: "Tuesday jazz", level: 1 })).toBeVisible();

  await page.getByRole("link", { name: "Date and time" }).click();
  await page.getByRole("combobox", { name: "Repeats", exact: true }).selectOption("WEEKLY");
  await page.getByRole("checkbox", { name: "Tuesday" }).check();
  await page.getByRole("checkbox", { name: "Thursday" }).check();
  await page.getByLabel("First date").fill(inDays(10));
  await page.getByLabel("Starts at").fill("19:00");
  await page.getByLabel("Lasts (minutes)").fill("150");
  await page.getByLabel("How does it end?").selectOption("count");
  await page.getByRole("spinbutton", { name: "Number of dates" }).fill("6");
  await page.getByRole("button", { name: "Save" }).click();

  // The dates it made are listed under the form.
  await expect(page.getByText("6 dates made.")).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "19:00" }).first()).toBeVisible();
});
