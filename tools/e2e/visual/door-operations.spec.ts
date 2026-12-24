import { expect as baseExpect, test, type Browser, type Page } from "@playwright/test";
import { api, sql } from "../tests/seed.ts";
import { assign, doubleEntry, joinAs } from "../tests/door-staff-support.ts";
import { seedPublishedEvent, ticketsOf } from "../tests/events-support.ts";
import { codeCount, codeFor } from "../tests/support.ts";
import { createTranslator } from "@beavent/i18n";
import { openAs, type Person } from "../tests/wallet-support.ts";

const BUSINESS_APP = process.env.BUSINESS_MOBILE_URL ?? "http://localhost:19007";
const expect = baseExpect.configure({ timeout: 60_000 });
test.use({ actionTimeout: 60_000 });

const SCHEMES = ["light", "dark"] as const;
const LANGUAGES = [
  ["am", "am-ET"],
  ["en", "en-US"],
] as const;

async function shot(page: Page, name: string) {
  await page.waitForTimeout(700);
  await page.screenshot({ path: `test-results/visual/${name}.png`, fullPage: true });
}

const shown = (page: Page, text: string | RegExp) =>
  page.getByText(text).filter({ visible: true }).first();
const button = (page: Page, name: string | RegExp) =>
  page.getByRole("button", { name }).filter({ visible: true }).first();
const link = (page: Page, name: string | RegExp) =>
  page.getByRole("link", { name }).filter({ visible: true }).first();

/**
 * Plan 7.1 and 7.5 in the business app (web build), for a person who works only at the door (the EVENT_STAFF role with a
 * BOX_OFFICE assignment): the tabs they see, "My door events", the event's screen, opening the cash drawer, selling,
 * the day's sales, a sale with its receipt, and counting and closing the drawer; and for the organizer, giving the
 * cash of a sale back. Amharic and English, light and dark, at a phone width (390 px) and a narrow one (320 px).
 * Screenshots: test-results/visual/door-ops-*.png
 */
test("door staff and the box office in every look", async ({ browser }) => {
  test.setTimeout(1_800_000);
  for (const scheme of SCHEMES)
    for (const [language, locale] of LANGUAGES)
      if (!process.env.DOOR_LOOK || process.env.DOOR_LOOK === `${language}-${scheme}`)
        await look(browser, scheme, language, locale);
});

async function look(
  browser: Browser,
  scheme: (typeof SCHEMES)[number],
  language: string,
  locale: string,
) {
  const tag = `door-ops-${language}-${scheme}`;
  const am = language === "am";
  const event = await seedPublishedEvent("Door ops look", [
    { name: "General", pricing: "PAID", priceMinor: 50_000, quantity: 100 },
    { name: "VIP", pricing: "PAID", priceMinor: 150_000, quantity: 10 },
  ]);
  const base = `/v1/orgs/${event.salon.orgId}/events/${event.eventId}`;
  const listed = await ticketsOf(event);
  const occurrenceId = listed.occurrenceId as string;
  sql(
    `update events.occurrences set starts_at = now() - interval '1 hour', ends_at = now() + interval '3 hours' where id = '${occurrenceId}'`,
  );
  const door = await joinAs(event.salon, "Selam", "EVENT_STAFF");
  await assign(event.salon, event.eventId, door.memberId, "BOX_OFFICE");

  const context = await browser.newContext({
    locale,
    colorScheme: scheme,
    viewport: { width: 390, height: 844 },
    timezoneId: "Africa/Addis_Ababa",
  });
  const page = await openAs(context, door as Person);
  await page.goto(BUSINESS_APP);

  // A door-only person starts on Check-in and sees only Check-in and More.
  await expect(shown(page, am ? "የእኔ የበር ዝግጅቶች" : "My door events")).toBeVisible();
  await expect(page.getByText(am ? "ቀን መቁጠሪያ" : "Calendar").filter({ visible: true })).toHaveCount(
    0,
  );
  await shot(page, `${tag}-1-my-events`);

  await shown(page, event.title).click();
  await expect(shown(page, am ? "የገንዘብ መሳቢያ" : "Cash drawer")).toBeVisible();
  await shot(page, `${tag}-2-event`);

  // The cash drawer: closed, open it, put in some cash.
  await link(page, am ? "የገንዘብ መሳቢያ" : "Cash drawer").click();
  await expect(shown(page, am ? "መሳቢያው ዝግ ነው።" : "The drawer is closed.")).toBeVisible();
  await shot(page, `${tag}-3-drawer-closed`);
  await page.getByLabel(am ? /መነሻ ገንዘብ/ : /Starting cash/).fill("1000");
  await button(page, am ? "መሳቢያውን ክፈት" : "Open the drawer").click();
  await expect(shown(page, am ? /መኖር ያለበት/ : /Should be in the drawer/)).toBeVisible();
  await shot(page, `${tag}-4-drawer-open`);

  // Two cash sales through the API, then the day's list.
  const sold = await api(
    "POST",
    `${base}/box-office/sales`,
    {
      occurrenceId,
      items: [{ ticketTypeId: event.types.General!, quantity: 3 }],
      buyerName: "Selam Bekele",
      buyerPhone: "0911223344",
    },
    door.access,
    { "Idempotency-Key": `ops-${Date.now()}-a` },
  );
  await api(
    "POST",
    `${base}/box-office/sales`,
    { occurrenceId, items: [{ ticketTypeId: event.types.VIP!, quantity: 1 }] },
    door.access,
    { "Idempotency-Key": `ops-${Date.now()}-b` },
  );
  await page.goBack();
  await link(page, am ? "የቀኑ ሽያጭ" : "Sales of the day").click();
  await expect(shown(page, sold.orderNumber)).toBeVisible();
  await shot(page, `${tag}-5-day`);
  await shown(page, sold.orderNumber).click();
  await expect(shown(page, am ? "ደረሰኝ" : "Receipt")).toBeVisible();
  await shot(page, `${tag}-6-sale`);
  await button(page, am ? "ደረሰኙን ለደንበኛው ላክ" : "Send the receipt to the customer").click();
  await expect(shown(page, am ? /በጽሑፍ መልእክት ተልኳል/ : /Sent by text message/)).toBeVisible();
  await shot(page, `${tag}-7-receipt-sent`);

  // Count and close the drawer: a difference is shown as it is typed.
  await page.goBack();
  await page.goBack();
  await link(page, am ? "የገንዘብ መሳቢያ" : "Cash drawer").click();
  await expect(shown(page, am ? "ቆጥረው ይዝጉ" : "Count and close")).toBeVisible();
  await page.getByLabel(am ? /የቆጠሩት ገንዘብ/ : /Cash counted/).fill("2000");
  await page.mouse.move(200, 400);
  await page.mouse.wheel(0, 900);
  await shot(page, `${tag}-8-drawer-count`);
  await context.close();
}

/**
 * Plan 6.6, 7.3 and 7.5 for the organizer in the business app: the events list, the event's screen, the numbers, the
 * attendees (search, one ticket taken back with a fresh code), the double entries (one decided), the controls (pause,
 * move a date with a fresh code, the cancel question), and giving back the cash of a box office sale. Screenshots:
 * test-results/visual/organizer-*.png
 */
test("the organizer's screens in every look", async ({ browser }) => {
  test.setTimeout(3_600_000);
  for (const scheme of SCHEMES)
    for (const [language, locale] of LANGUAGES)
      if (!process.env.DOOR_LOOK || process.env.DOOR_LOOK === `${language}-${scheme}`)
        await organizer(browser, scheme, language, locale);
});

async function organizer(
  browser: Browser,
  scheme: (typeof SCHEMES)[number],
  language: string,
  locale: string,
) {
  const tag = `organizer-${language}-${scheme}`;
  const am = language === "am";
  const t = createTranslator(am ? "am" : "en");
  const event = await seedPublishedEvent("Organizer look", [
    { name: "General", pricing: "PAID", priceMinor: 50_000, quantity: 100 },
    { name: "VIP", pricing: "PAID", priceMinor: 150_000, quantity: 10 },
  ]);
  const base = `/v1/orgs/${event.salon.orgId}/events/${event.eventId}`;
  const listed = await ticketsOf(event);
  const occurrenceId = listed.occurrenceId as string;
  sql(
    `update events.occurrences set starts_at = now() - interval '1 hour', ends_at = now() + interval '3 hours' where id = '${occurrenceId}'`,
  );
  // An organizer has the events capability (the seeded business was set up for appointments).
  sql(
    `insert into tenant.organization_capabilities (org_id, capability) values ('${event.salon.orgId}', 'EVENTS') on conflict do nothing`,
  );
  const owner = event.salon.token;
  await api(
    "POST",
    `${base}/box-office/drawer/open`,
    { occurrenceId, openingFloatMinor: 100_000 },
    owner,
  );
  const sold = await api(
    "POST",
    `${base}/box-office/sales`,
    {
      occurrenceId,
      items: [{ ticketTypeId: event.types.General!, quantity: 2 }],
      buyerName: "Selam Bekele",
      buyerPhone: "0911223344",
    },
    owner,
    { "Idempotency-Key": `org-${Date.now()}-a` },
  );
  await api(
    "POST",
    `${base}/box-office/sales`,
    {
      occurrenceId,
      items: [{ ticketTypeId: event.types.VIP!, quantity: 1 }],
      buyerName: "Dawit Haile",
    },
    owner,
    { "Idempotency-Key": `org-${Date.now()}-b` },
  );
  await doubleEntry(event.salon, event.eventId, sold.tickets[0].qrSecret);

  const context = await browser.newContext({
    locale,
    colorScheme: scheme,
    viewport: { width: 390, height: 844 },
    timezoneId: "Africa/Addis_Ababa",
  });
  const page = await openAs(context, {
    phone: event.salon.phone,
    name: "Owner",
    access: event.salon.token,
    refresh: event.salon.refresh,
  });
  const row = (name: string | RegExp) =>
    page.getByRole("link", { name }).filter({ visible: true }).last();
  const label = (key: Parameters<typeof t>[0]) =>
    page.getByLabel(t(key), { exact: true }).filter({ visible: true }).first();
  // A step-up the session did a few minutes ago is still good, so the sheet asks for a code only when it has run out:
  // answer it when it comes, and go on when the action simply went through.
  const confirmWithCode = async (
    done: ReturnType<typeof shown>,
    seen: number,
    shotName: string,
  ) => {
    const code = page.getByLabel(t("mobile.stepUp.code"), { exact: true });
    await expect(code.or(done)).toBeVisible();
    if (!(await code.isVisible())) return;
    await shot(page, shotName);
    await code.fill(await codeFor(event.salon.phone, seen));
    await button(page, t("mobile.stepUp.confirm")).click();
  };
  await page.goto(`${BUSINESS_APP}/checkin`);

  // The organizer sees every tab, and the events list from Check-in.
  await expect(shown(page, t("door.mine.title"))).toBeVisible();
  await expect(shown(page, t("nav.calendar"))).toBeVisible();
  await shot(page, `${tag}-1-checkin`);
  await row(t("door.mine.all")).click();
  await expect(shown(page, event.title)).toBeVisible();
  await shot(page, `${tag}-2-events`);
  await button(page, t("events.app.tab.DRAFTS")).click();
  await expect(shown(page, t("events.app.empty.DRAFTS.title"))).toBeVisible();
  await shot(page, `${tag}-3-events-drafts`);
  await button(page, t("events.app.tab.PAST")).click();
  await expect(shown(page, t("events.app.empty.PAST.title"))).toBeVisible();
  await button(page, t("events.app.tab.UPCOMING")).click();
  await shown(page, event.title).click();
  await expect(shown(page, t("door.event.organizer"))).toBeVisible();
  await shot(page, `${tag}-4-event`);

  // The numbers.
  await row(t("door.event.numbers")).click();
  await expect(shown(page, t("events.ops.sales.money"))).toBeVisible();
  await shot(page, `${tag}-5-numbers`);
  await page.goBack();

  // The attendees: a search, then one ticket taken back with a fresh code.
  await row(t("events.ops.step.attendees")).click();
  await expect(shown(page, new RegExp(sold.tickets[0].serial))).toBeVisible();
  await shot(page, `${tag}-6-attendees`);
  await page.getByPlaceholder(t("events.ops.attendees.search")).fill("Dawit");
  await expect(shown(page, "Dawit Haile")).toBeVisible();
  await expect(shown(page, "Selam Bekele")).toHaveCount(0);
  await shot(page, `${tag}-7-attendees-search`);
  await page.getByPlaceholder(t("events.ops.attendees.search")).fill("");
  await expect(shown(page, new RegExp(sold.tickets[1].serial))).toBeVisible();
  await row(new RegExp(sold.tickets[1].serial)).click();
  await shot(page, `${tag}-8-ticket`);
  await label("events.ops.void.reason").fill("A comp for the sponsor");
  await button(page, t("events.ops.void.open")).click();
  await expect(shown(page, t("events.app.void.question"))).toBeVisible();
  await shot(page, `${tag}-9-void-question`);
  let seen = codeCount(event.salon.phone);
  await button(page, t("events.ops.void.confirm")).click();
  await confirmWithCode(shown(page, t("events.ops.status.VOID")), seen, `${tag}-10-void-code`);
  await expect(shown(page, t("events.ops.status.VOID"))).toBeVisible();
  await shot(page, `${tag}-11-voided`);
  await page.goBack();

  // The double entry: both entries are shown; the manager says which stands.
  await row(t("door.conflicts.screen.title")).click();
  await expect(shown(page, new RegExp(sold.tickets[0].serial))).toBeVisible();
  await shot(page, `${tag}-12-conflicts`);
  await row(new RegExp(sold.tickets[0].serial)).click();
  await page.getByRole("radio", { name: /Left door/ }).click();
  await label("door.conflicts.sheet.note").fill("The left door saw the holder's face");
  await shot(page, `${tag}-13-conflict-decide`);
  await button(page, t("door.conflicts.sheet.save")).click();
  await expect(shown(page, t("door.conflicts.screen.empty.OPEN.title"))).toBeVisible();
  await button(page, t("door.conflicts.screen.tab.RESOLVED")).click();
  await expect(shown(page, new RegExp(t("door.conflicts.decision.FIRST_STANDS")))).toBeVisible();
  await shot(page, `${tag}-14-conflict-decided`);
  await page.goBack();

  // The controls: pause and resume, moving the date (a fresh code), and the cancel question.
  await row(t("events.ops.step.manage")).click();
  await expect(shown(page, t("events.ops.pause.title"))).toBeVisible();
  await shot(page, `${tag}-15-manage`);
  await button(page, t("events.ops.pause.action")).click();
  await expect(shown(page, t("events.ops.pause.done"))).toBeVisible();
  await shot(page, `${tag}-16-paused`);
  await button(page, t("events.ops.resume.action")).click();
  await expect(shown(page, t("events.ops.resume.done"))).toBeVisible();
  const next = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
  await label("events.ops.postpone.startDate").fill(next);
  await label("events.ops.postpone.startTime").fill("18:30");
  await label("events.ops.postpone.endTime").fill("21:30");
  await label("events.ops.postpone.reason").fill("The hall is not ready");
  await button(page, t("events.app.postpone.review")).click();
  await expect(shown(page, t("events.ops.postpone.confirm"))).toBeVisible();
  await shot(page, `${tag}-17-postpone-question`);
  seen = codeCount(event.salon.phone);
  await button(page, t("events.ops.postpone.action")).click();
  await confirmWithCode(
    shown(page, t("events.ops.postpone.done")),
    seen,
    `${tag}-18-postpone-code`,
  );
  await expect(shown(page, t("events.ops.postpone.done"))).toBeVisible();
  await shot(page, `${tag}-19-postponed`);
  await button(page, t("events.ops.cancel.action")).click();
  await expect(shown(page, t("events.ops.cancel.confirm"))).toBeVisible();
  await shot(page, `${tag}-20-cancel-question`);
  await button(page, t("events.ops.cancel.keep")).click();
  await page.goBack();

  // Giving back the cash of a sale.
  await row(t("door.day.title")).click();
  await row(new RegExp(sold.orderNumber)).click();
  await button(page, t("refund.title")).click();
  await expect(shown(page, t("refund.reason"))).toBeVisible();
  await shot(page, `${tag}-21-refund`);
  await label("refund.note").fill("The buyer changed their mind");
  const [before, after] = t("door.refund.give", { amount: "§" }).split("§");
  await button(page, new RegExp(`^${before}.*\\d.*${after}$`)).click();
  // The screen starts with one of the two tickets chosen (the stepper's buttons also start with "Give back": the amount has digits).
  await expect(
    shown(page, new RegExp(t("door.refund.tickets", { count: 1 }).replace(/[()]/g, "\\$&"))),
  ).toBeVisible();
  await shot(page, `${tag}-22-refunded`);

  // The same screens on the narrowest phone (320 px): nothing runs off the side, nothing is cut.
  await page.setViewportSize({ width: 320, height: 700 });
  const at = (path: string) => `${BUSINESS_APP}/event/${event.salon.orgId}/${event.eventId}${path}`;
  for (const [name, path, wait] of [
    ["event", "", t("door.event.organizer")],
    ["numbers", "/numbers", t("events.ops.sales.money")],
    ["attendees", "/attendees", new RegExp(sold.tickets[0].serial)],
    ["manage", "/manage", t("events.ops.pause.title")],
    ["conflicts", `/conflicts?d=${occurrenceId}`, t("door.conflicts.screen.tab.OPEN")],
    ["drawer", `/drawer?d=${occurrenceId}`, t("cash.close.title")],
    ["day", `/day?d=${occurrenceId}`, sold.orderNumber],
  ] as const) {
    await page.goto(at(path));
    await expect(shown(page, wait)).toBeVisible();
    await shot(page, `${tag}-320-${name}`);
  }
  await context.close();
}
