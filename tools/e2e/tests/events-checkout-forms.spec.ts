import { expect as baseExpect, test, type Page } from "@playwright/test";
import { api, query, sql } from "./seed.ts";
import { seedPublishedEvent, signUp, WEB, type SeededEvent } from "./events-support.ts";
import { codeCount, codeFor, phoneEnding, sendCode } from "./support.ts";

// The web app answers each price check through the server: give a busy dev machine time.
const expect = baseExpect.configure({ timeout: 30_000 });

async function webSignIn(page: Page, signInUrl: string, phone: string, typed: string) {
  await page.goto(signInUrl);
  await page.getByLabel(/Phone number or/).fill(typed);
  const seen = codeCount(phone);
  await sendCode(page.getByRole("button", { name: "Send code" }), phone);
  await page.getByLabel(/Code sent to/).fill(await codeFor(phone, seen));
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => !url.pathname.endsWith("/sign-in"));
}

/** The organizer, signed in to the console of an event (a number is asked for a code once in 30 seconds). */
async function organizer(page: Page, event: SeededEvent) {
  await page.waitForTimeout(31_000);
  await webSignIn(
    page,
    `${WEB}/en/business/sign-in`,
    event.salon.phone,
    `0${event.salon.phone.slice(4)}`,
  );
}

const console_ = (event: SeededEvent, step: string) =>
  `${WEB}/en/business/o/${event.salon.orgId}/events/${event.eventId}?step=${step}`;

/**
 * Plan 6.4 (the rest of checkout): the organizer asks questions, makes an access code for a hidden ticket and offers an
 * add-on in the console; a buyer types the code, adds the add-on, names each person, answers, pays, and finds what to
 * collect on the order; the organizer then sees the answers and what to hand over in the list of people coming.
 */
test("questions, an access code and an add-on: set in the console, used at checkout, seen in the attendee list", async ({
  browser,
}) => {
  test.setTimeout(900_000);
  const event = await seedPublishedEvent("Courtyard Gala", [
    { name: "General", priceMinor: 50_000, quantity: 50, attendeeDetails: true },
    { name: "Sponsor table", pricing: "FREE", quantity: 5, visibility: "HIDDEN" },
  ]);

  // --- the organizer sets it up ---------------------------------------------------------------------------------
  const admin = await (await browser.newContext({ locale: "en-US" })).newPage();
  await organizer(admin, event);
  await admin.goto(console_(event, "checkout"));
  await expect(admin.getByRole("heading", { name: "Questions", level: 2 })).toBeVisible();
  await expect(admin.getByText("No questions yet.")).toBeVisible();

  await admin.getByRole("link", { name: "Add a question" }).click();
  await admin.getByLabel("Question in English").fill("How did you hear about us?");
  await admin.getByLabel("Buyers must answer it").check();
  await admin.getByRole("button", { name: "Save" }).click();
  await expect(admin.getByRole("link", { name: /How did you hear about us\?/ })).toContainText(
    "Required",
  );

  await admin.getByRole("link", { name: "Add a question" }).click();
  await admin.getByLabel("Question in English").fill("T-shirt size");
  await admin.getByLabel(/^Asked/).selectOption("ATTENDEE");
  await admin.getByRole("combobox", { name: "Answer", exact: true }).selectOption("CHOICE");
  await admin.getByLabel("Answer 1 in English").fill("Small");
  await admin.getByLabel("Answer 2 in English").fill("Large");
  await admin.getByRole("button", { name: "Save" }).click();
  await expect(admin.getByRole("link", { name: /T-shirt size/ })).toContainText("For each ticket");

  await admin.getByRole("link", { name: "Access codes" }).click();
  await expect(admin.getByText("No codes yet.")).toBeVisible();
  await admin.getByRole("link", { name: "Make a code" }).click();
  await admin.getByLabel(/^Code/).fill("VIPGUEST");
  await admin.getByLabel("Sponsor table").check();
  await admin.getByLabel(/^Most orders/).fill("2");
  await admin.getByRole("button", { name: "Save" }).click();
  await expect(admin.getByRole("link", { name: /VIPGUEST/ })).toContainText("0 of 2 orders");
  await expect(admin.getByRole("link", { name: /VIPGUEST/ })).toContainText("Sponsor table");

  await admin.getByRole("link", { name: "Add-ons" }).click();
  await admin.getByRole("link", { name: "Add an add-on" }).click();
  await admin.getByLabel("Name in English").fill("T-shirt");
  await admin.getByLabel(/^Where to collect it, in English/).fill("Merch desk by the main gate");
  await admin.getByLabel("Price", { exact: true }).fill("300");
  await admin.getByLabel(/^In stock for each date/).fill("10");
  await admin.getByLabel("Most in one order").fill("2");
  await admin.getByRole("button", { name: "Save" }).click();
  await expect(admin.getByRole("link", { name: /T-shirt/ })).toContainText("10 on each date");

  // --- a buyer ---------------------------------------------------------------------------------------------------
  const context = await browser.newContext({ locale: "en-US", timezoneId: "Africa/Addis_Ababa" });
  const page = await context.newPage();
  await page.goto(`${WEB}${event.path()}`);
  await expect(page.getByRole("heading", { name: "Tickets", level: 2 })).toBeVisible();
  // Nothing tells that a hidden ticket exists.
  await expect(page.getByText("Sponsor table")).toHaveCount(0);

  // A wrong code says it does not work; the right one adds the hidden ticket to the list.
  await page.getByRole("button", { name: "Have a promo or access code?" }).click();
  await page.getByLabel("Promo or access code").fill("NOT-A-CODE");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.getByText("We'll check it when you choose tickets.")).toBeVisible();
  await expect(page.getByText("Sponsor table")).toHaveCount(0);
  await page.getByLabel("Promo or access code").fill("vipguest");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.getByText("Code accepted.")).toBeVisible();
  await expect(page.getByText("Sponsor table")).toBeVisible();
  await expect(page.getByText("Unlocked with code")).toBeVisible();

  // Two General tickets and a T-shirt.
  await page.getByRole("button", { name: "More: General" }).click();
  await page.getByRole("button", { name: "More: General" }).click();
  await page.getByRole("button", { name: "More: Sponsor table" }).click();
  await expect(page.getByText("3 tickets · Br 1,000")).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();

  // Questions: the pay button waits for every name and required answer.
  const phone = phoneEnding("0001");
  await expect(page.getByRole("group", { name: "A few questions" })).toBeVisible();
  const seen = codeCount(phone);
  await page.getByLabel("Your name").fill("Meron Tesfaye");
  await page.getByRole("textbox", { name: "Phone number", exact: true }).fill(phone);
  await sendCode(page.getByRole("button", { name: "Send code" }), phone);
  await page.getByLabel(/Code sent to/).fill(await codeFor(phone, seen));
  const next = page.getByRole("button", { name: "Continue" });
  await expect(next).toBeDisabled();
  // The required answer is still missing, so the names alone do not open the next step.
  await page.getByLabel("Name of the person this ticket is for").nth(0).fill("Meron Tesfaye");
  await page.getByLabel("Name of the person this ticket is for").nth(1).fill("Hana Girma");
  await expect(next).toBeDisabled();
  await page.getByLabel("How did you hear about us?").fill("A friend sent the link");
  // The T-shirt size is optional.
  await page.getByLabel("T-shirt size").nth(0).selectOption({ label: "Small" });
  await page.getByLabel("T-shirt size").nth(1).selectOption({ label: "Large" });
  await expect(next).toBeEnabled();
  await next.click();

  // The add-ons, as their own step; the T-shirt is added and the total follows.
  await expect(page.getByRole("heading", { name: "Add to your order" })).toBeVisible();
  await expect(page.getByText("Collect: Merch desk by the main gate")).toBeVisible();
  await page.getByRole("button", { name: "More: T-shirt" }).click();
  await expect(page.getByText("1 × T-shirt")).toBeVisible();
  const pay = page.getByRole("button", { name: "Pay Br 1,300" });
  await expect(pay).toBeEnabled();
  await pay.click();

  await page.waitForURL(/\/pay\//);
  await page.getByRole("button", { name: "Pay", exact: true }).click();
  await page.waitForURL(/\/en\/tickets\/order\/[0-9a-f-]{36}\?result=success/);
  await expect(page.getByRole("status").first()).toHaveText("You're going", { timeout: 40_000 });
  await expect(page.getByRole("heading", { name: "To collect at the event" })).toBeVisible();
  await expect(page.getByText("Merch desk by the main gate")).toBeVisible();
  await expect(page.getByText("2 × General")).toBeVisible();
  await expect(page.getByText("1 × T-shirt").first()).toBeVisible();

  // --- the organizer sees it -------------------------------------------------------------------------------------
  await admin.goto(console_(event, "attendees"));
  await expect(admin.getByText("Hana Girma")).toBeVisible();
  await expect(admin.getByText("Meron Tesfaye").first()).toBeVisible();
  await expect(admin.getByText("T-shirt size").first()).toBeVisible();
  await expect(admin.getByText("Large")).toBeVisible();
  await expect(admin.getByText("A friend sent the link").first()).toBeVisible();
  await expect(admin.getByText("To hand over: 1 × T-shirt")).toHaveCount(1);
  // The access code counts its use.
  await admin.goto(`${console_(event, "checkout")}&part=codes`);
  await expect(admin.getByRole("link", { name: /VIPGUEST/ })).toContainText("1 of 2 orders");
});

/** A promo code on tickets (6.4): typed, applied and named on the summary, and an unknown one is said to be wrong. */
test("a promo code is typed, applied and named in the order summary", async ({ browser }) => {
  test.setTimeout(300_000);
  const event = await seedPublishedEvent("Promo Concert", [
    { name: "General", priceMinor: 100_000, quantity: 50 },
  ]);
  sql(
    `insert into commerce.promotions (org_id, market_id, name, kind, percent_off, currency_code, eligibility, valid_during) ` +
      `values ('${event.salon.orgId}', (select id from ref.markets where code = 'ET'), 'Early supporters', 'PERCENT_OFF', 10, 'ETB', 'EVERYONE', tstzrange('2026-01-01', '2030-12-31'))`,
  );
  const promotion = query(
    `select id from commerce.promotions where org_id = '${event.salon.orgId}'`,
  )[0];
  sql(
    `insert into commerce.promo_codes (org_id, promotion_id, code, kind, valid_during) values ('${event.salon.orgId}', '${promotion}', 'EARLY10', 'DISCOUNT', tstzrange('2026-01-01', '2030-12-31'))`,
  );
  const page = await (await browser.newContext({ locale: "en-US" })).newPage();
  await page.goto(`${WEB}${event.path()}`);
  await page.getByRole("button", { name: "More: General" }).click();
  await expect(page.getByText("1 ticket · Br 1,000")).toBeVisible();
  await page.getByRole("button", { name: "Have a promo or access code?" }).click();
  await page.getByLabel("Promo or access code").fill("NOSUCH");
  await page.getByLabel("Promo or access code").press("Enter");
  await expect(page.getByText("That code isn't valid for this event.")).toBeVisible();
  await page.getByLabel("Promo or access code").fill("early10");
  await page.getByLabel("Promo or access code").press("Enter");
  await expect(page.getByText("Code applied.")).toBeVisible();
  await expect(page.getByText("Discount (EARLY10)")).toBeVisible();
  await expect(page.getByText("1 ticket · Br 900")).toBeVisible();
});

/** The cap before a first event (docs/04 §3): buyers are told paid sales are paused, the organizer is told why. */
test("when the cap on early online sales is reached, buyers and the organizer are told", async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const event = await seedPublishedEvent("Capped Night", [
    { name: "General", priceMinor: 50_000, quantity: 50 },
    { name: "Friends", pricing: "FREE", quantity: 5 },
  ]);
  // The organizer's limit is Br 500; someone has just bought one ticket, which is all of it.
  sql(
    `insert into trust.risk_profiles (org_id, max_outstanding_receivable_minor, currency_code) values ('${event.salon.orgId}', 50000, 'ETB')`,
  );
  const buyer = await signUp();
  await api(
    "POST",
    "/v1/me/event-orders",
    {
      organizerSlug: event.salon.orgSlug,
      eventSlug: event.slug,
      items: [{ ticketTypeId: event.types["General"], quantity: 1 }],
    },
    buyer.token,
  );
  const page = await (await browser.newContext({ locale: "en-US" })).newPage();
  await page.goto(`${WEB}${event.path()}`);
  await expect(page.getByRole("heading", { name: "Tickets", level: 2 })).toBeVisible();
  await expect(page.getByText(/Online sales for this event are paused for now/)).toBeVisible();
  // The paid ticket has no stepper; the free one does.
  await expect(page.getByRole("button", { name: "More: General" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "More: Friends" })).toBeVisible();

  const admin = await (await page.context().browser()!.newContext({ locale: "en-US" })).newPage();
  await organizer(admin, event);
  await admin.goto(console_(event, "sales"));
  await expect(admin.getByText("Online sales are paused")).toBeVisible();
  await expect(admin.getByText(/reached the limit of Br\s500/)).toBeVisible();
});
