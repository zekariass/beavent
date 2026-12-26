import { expect, test, type Locator, type Page } from "@playwright/test";
import { api, query, seedStaff, sql } from "./seed.ts";
import { seedPublishedEvent, signUp } from "./events-support.ts";
import { placeOrder } from "./ops-support.ts";
import { codeCount, codeFor, followPages, sendCode, uniqueTag } from "./support.ts";

const ADMIN = `${process.env.WEB_URL ?? "http://localhost:3000"}/${process.env.ADMIN_PATH ?? "ops"}`;

/** The number under a label of "Held here" on a venue page (Events, Dates, Dates to come, Tickets issued). */
const stat = (page: Page, label: string): Locator =>
  page
    .locator("dl > div")
    .filter({ has: page.getByText(label, { exact: true }) })
    .locator("dd");

/** Adds a shared venue in the admin console (the "Add a venue" form) and answers its id from the search result. */
async function addVenue(page: Page, name: string, tag: string): Promise<string> {
  await page.goto(`${ADMIN}/venues`);
  const form = page
    .locator("details")
    .filter({ has: page.getByText("Add a venue", { exact: true }) })
    .first();
  await form.getByText("Add a venue", { exact: true }).click();
  await form.getByLabel("Name (English)").fill(name);
  await form.getByLabel(/^Landmark \(English\)/).fill(`Next to the fountain ${tag}`);
  await form.getByRole("textbox", { name: "City", exact: true }).fill("Addis Ababa");
  await form.getByRole("button", { name: "Add venue" }).click();
  await expect(form.getByText("Added. Organizers can pick it now.")).toBeVisible();
  await page.goto(`${ADMIN}/venues?q=${encodeURIComponent(name)}`);
  const href = await page.getByRole("link", { name, exact: true }).getAttribute("href");
  const id = /\/venues\/([0-9a-f-]{36})/.exec(href ?? "")?.[1];
  if (!id) throw new Error(`no venue id in the link of ${name}: ${href}`);
  return id;
}

/**
 * Admin console (docs/07 6.1): an admin merges a duplicate shared venue into the one that is kept. Two venues are added
 * in the console, an event with a ticket sold sits at the duplicate; the merge flow compares the two, asks for a fresh
 * code and a reason, moves the date, and the kept venue then shows what is held there (the usage numbers), the old link
 * opens the kept venue, the tickets sold before keep the address they were sold with, and the audit log has the merge with its reason.
 */
test("an admin merges a duplicate venue into the one kept, with a fresh code, and the numbers follow", async ({
  browser,
}) => {
  test.setTimeout(360_000);
  const tag = uniqueTag();
  const duplicateName = `Dup Hall ${tag}`;
  const keptName = `Kept Hall ${tag}`;
  const reason = `Same hall entered twice ${tag}`;

  // OPS_ADMIN may manage venues and read the audit log; the seed signs the account in once (a code was sent).
  const staff = await seedStaff("OPS_ADMIN");
  let lastCode = Date.now();
  const event = await seedPublishedEvent("Merge Night", [
    { name: "Open door", pricing: "FREE", quantity: 20 },
  ]);

  const context = await browser.newContext({
    locale: "en-US",
    viewport: { width: 1280, height: 900 },
  });
  const page = await context.newPage();
  // A new sign-in code can be sent 30 seconds after the last one to the same number.
  const waitOutResend = async () => {
    const left = 31_000 - (Date.now() - lastCode);
    if (left > 0) await page.waitForTimeout(left);
    lastCode = Date.now();
  };
  await waitOutResend();
  await page.goto(`${ADMIN}/sign-in`);
  await page.getByLabel(/Phone number or/).fill(staff);
  const signIn = codeCount(staff);
  await sendCode(page.getByRole("button", { name: "Send code" }), staff);
  await page.getByLabel(/Code sent to/).fill(await codeFor(staff, signIn));
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => !url.pathname.endsWith("/sign-in"));

  // Two venues, entered twice by mistake; the event is held at the duplicate and one person buys two tickets there.
  const duplicateId = await addVenue(page, duplicateName, tag);
  const keptId = await addVenue(page, keptName, tag);
  sql(
    `update events.occurrences set place_id = '${duplicateId}' where event_id = '${event.eventId}'`,
  );
  sql(`update events.events set location_id = null where id = '${event.eventId}'`);
  const buyer = await signUp();
  const order = await placeOrder(event, buyer.token, [{ name: "Open door", quantity: 2 }]);
  expect(order.status).toBe("CONFIRMED");
  const before = await api("GET", "/v1/me/tickets", undefined, buyer.token);
  expect(JSON.stringify(before.items)).toContain(duplicateName);

  // The duplicate's page: what is held there.
  await page.goto(`${ADMIN}/venues/${duplicateId}`);
  await expect(page.getByRole("heading", { level: 1, name: duplicateName })).toBeVisible();
  await expect(stat(page, "Events")).toHaveText("1");
  await expect(stat(page, "Dates")).toHaveText("1");
  await expect(stat(page, "Dates to come")).toHaveText("1");
  await expect(stat(page, "Tickets issued")).toHaveText("2");
  await page.getByRole("link", { name: "Merge into another venue" }).click();

  // Step 1: the venue to keep. Step 2: side by side, what the merge does.
  await page.getByPlaceholder(/to keep$/).fill(keptName);
  await page.getByPlaceholder(/to keep$/).press("Enter");
  const keptRow = await followPages(page, page.getByRole("row").filter({ hasText: keptName }));
  await expect(keptRow).toHaveCount(1);
  await expect(page.getByRole("row").filter({ hasText: duplicateName })).toHaveCount(0);
  await keptRow.getByRole("link", { name: "Keep this one" }).click();
  await expect(page.getByRole("heading", { name: "Side by side" })).toBeVisible();
  const events = page.getByRole("row").filter({ hasText: "Events and dates" });
  await expect(events).toContainText("Events 1 · dates 1 · to come 1");
  await expect(events).toContainText("Events 0 · dates 0 · to come 0");
  const tickets = page.getByRole("row").filter({ hasText: "Tickets issued" });
  await expect(tickets.getByRole("cell").nth(1)).toHaveText("2");
  await expect(tickets.getByRole("cell").nth(2)).toHaveText("0");
  await expect(
    page.getByText("2 tickets already issued keep the address they were sold with."),
  ).toBeVisible();
  await expect(page.getByText("This can't be undone")).toBeVisible();

  // Nothing is merged without a fresh code: the form is not there until the code is confirmed.
  await expect(page.getByRole("button", { name: "Merge venue" })).toHaveCount(0);
  await waitOutResend();
  const stepUp = codeCount(staff);
  await sendCode(page.getByRole("button", { name: "Send code" }), staff);
  await page.getByLabel(/Code sent to/).fill(await codeFor(staff, stepUp));
  await page.getByRole("button", { name: "Confirm" }).click();
  await page.getByLabel("Why (audited)").fill(reason);
  await page.getByRole("button", { name: "Merge venue" }).click();

  // The kept venue opens with the result, and holds what the duplicate held.
  await expect(page).toHaveURL(new RegExp(`/venues/${keptId}\\?merged=${duplicateId}`));
  await expect(
    page.getByText(
      `${duplicateName} was merged into this venue: 1 dates moved, 2 tickets keep their old address.`,
    ),
  ).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: keptName })).toBeVisible();
  await expect(stat(page, "Events")).toHaveText("1");
  await expect(stat(page, "Dates")).toHaveText("1");
  await expect(stat(page, "Dates to come")).toHaveText("1");
  // The two tickets already sold keep the duplicate's address, so they are not counted at the kept venue.
  await expect(stat(page, "Tickets issued")).toHaveText("0");
  await expect(page.getByRole("cell", { name: event.title })).toBeVisible();

  // A ticket sold now carries the kept venue, and the kept venue's count follows.
  const later = await signUp();
  await placeOrder(event, later.token, [{ name: "Open door", quantity: 1 }]);
  const sold = await api("GET", "/v1/me/tickets", undefined, later.token);
  expect(JSON.stringify(sold.items)).toContain(keptName);
  expect(JSON.stringify(sold.items)).not.toContain(duplicateName);
  await page.reload();
  await expect(stat(page, "Tickets issued")).toHaveText("1");

  // The duplicate's old link opens the kept venue; the duplicate is gone from the active list.
  await page.goto(`${ADMIN}/venues/${duplicateId}`);
  await expect(page).toHaveURL(new RegExp(`/venues/${keptId}\\?from=${duplicateId}`));
  await expect(
    page.getByText(`${duplicateName} was merged into this venue, so its link opens this one.`),
  ).toBeVisible();
  await page.goto(`${ADMIN}/venues?q=${tag}`);
  await expect(page.getByRole("link", { name: keptName, exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: duplicateName, exact: true })).toHaveCount(0);

  // The date moved; the tickets sold before the merge keep the address they were sold with.
  expect(
    query(`select place_id from events.occurrences where event_id = '${event.eventId}'`),
  ).toEqual([keptId]);
  const after = await api("GET", "/v1/me/tickets", undefined, buyer.token);
  expect(JSON.stringify(after.items)).toContain(duplicateName);
  expect(JSON.stringify(after.items)).not.toContain(keptName);

  // The audit log has the merge with its reason and what moved: a venue belongs to no organization, so it is under
  // "Platform".
  await page.goto(`${ADMIN}/audit`);
  await page.getByRole("link", { name: "Platform", exact: true }).click();
  await page.waitForURL(/scope=platform/);
  await expect(
    page.getByText("Entries that belong to no organization", { exact: false }),
  ).toBeVisible();
  await page.getByPlaceholder(/^Action/).fill("venue.merged");
  await page.getByRole("button", { name: "Filter" }).click();
  const audited = page.getByRole("row").filter({ hasText: duplicateId });
  await expect(audited).toHaveCount(1);
  await expect(audited).toContainText("venue.merged");
  await expect(audited).toContainText(reason);
  await expect(audited).toContainText(`"intoVenueId":"${keptId}"`);
  await expect(audited).toContainText(`"dates":1`);
  await expect(audited).toContainText(`"ticketsKeepingAddress":2`);
  await context.close();
});
