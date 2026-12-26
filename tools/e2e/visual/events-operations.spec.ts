import { expect as baseExpect, test, type Page } from "@playwright/test";
import { api, sql, stepUpToken } from "../tests/seed.ts";
import { seedPublishedEvent } from "../tests/events-support.ts";
import { namedBuyer, payOrder, placeOrder } from "../tests/ops-support.ts";
import { codeCount, codeFor, sendCode } from "../tests/support.ts";

const expect = baseExpect.configure({ timeout: 60_000 });
test.use({ actionTimeout: 30_000 });
const WEB = process.env.WEB_URL ?? "http://localhost:3000";
const SCHEMES = ["light", "dark"] as const;
const LANGUAGES = ["am", "en"] as const;
const PHONE = { width: 360, height: 740 };
const DESKTOP = { width: 1280, height: 800 };

async function shot(page: Page, name: string) {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.waitForTimeout(400);
  await page.screenshot({ path: `test-results/visual/${name}.png`, fullPage: true });
}

async function signIn(page: Page, phone: string) {
  await page.goto(`${WEB}/en/business/sign-in`);
  await page.getByLabel(/Phone number or/).fill(`0${phone.slice(4)}`);
  const seen = codeCount(phone);
  await sendCode(page.getByRole("button", { name: "Send code" }), phone);
  await page.getByLabel(/Code sent to/).fill(await codeFor(phone, seen));
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => !url.pathname.endsWith("/sign-in"));
}

/** A page in both languages and themes at desktop and phone width; `before` prepares the page (opens a panel). */
async function everyLook(
  page: Page,
  url: string,
  name: string,
  before?: (page: Page, language: string) => Promise<void>,
) {
  for (const scheme of SCHEMES) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const language of LANGUAGES) {
      for (const [viewport, size] of [
        ["desktop", DESKTOP],
        ["phone", PHONE],
      ] as const) {
        await page.setViewportSize(size);
        await page.goto("about:blank");
        await page.goto(url.replace("LANG", language));
        await expect(page.locator("main, body").first()).toBeVisible();
        if (before) await before(page, language);
        await shot(page, `ops-${name}-${language}-${scheme}-${viewport}`);
      }
    }
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize(DESKTOP);
}

/**
 * Plan 6.6 screens: the organizer's sales numbers, attendee list (rows, empty, filtered, with the download and
 * take-back panels open) and the manage tab (on sale, paused, the cancel confirmation, a cancelled event with the
 * refunds' progress and one that waits for the organizer's advance), in both languages and themes at phone and desktop width.
 */
test("events operations · sales, attendees and manage, both languages, both themes", async ({
  browser,
}) => {
  test.setTimeout(1_800_000);
  const types = [
    { name: "General", priceMinor: 50_000, quantity: 100 },
    { name: "VIP table", priceMinor: 400_000, quantity: 6, admissions: 4 },
    { name: "Student", pricing: "FREE" as const, quantity: 10 },
  ];
  const main = await seedPublishedEvent("Courtyard Jazz", types, { buyerFeeBps: 400 });
  for (const [first, name, quantity] of [
    ["Hana", "General", 2],
    ["Meron", "General", 3],
    ["Abebe", "VIP table", 1],
  ] as const) {
    const buyer = await namedBuyer(first);
    const order = await placeOrder(main, buyer.token, [{ name, quantity }]);
    await payOrder(order.id, buyer.token);
  }
  const student = await namedBuyer("Selam");
  await placeOrder(main, student.token, [{ name: "Student", quantity: 1 }]);
  const idle = await namedBuyer("Dawit");
  await placeOrder(main, idle.token, [{ name: "General", quantity: 1 }]); // waiting for payment
  const quiet = await seedPublishedEvent("Quiet Night", [{ name: "General", pricing: "FREE" }]);
  const paused = await seedPublishedEvent("Paused Night", [
    { name: "General", pricing: "FREE", quantity: 5 },
  ]);
  await api(
    "POST",
    `/v1/orgs/${paused.salon.orgId}/events/${paused.eventId}/pause`,
    {
      reason: "A problem at the venue",
    },
    paused.salon.token,
  );

  const cancelled = await seedPublishedEvent("Cancelled Night", types, { buyerFeeBps: 400 });
  for (const first of ["Lulit", "Kidus"]) {
    const buyer = await namedBuyer(first);
    const order = await placeOrder(cancelled, buyer.token, [{ name: "General", quantity: 2 }]);
    await payOrder(order.id, buyer.token);
  }
  await api(
    "POST",
    `/v1/orgs/${cancelled.salon.orgId}/events/${cancelled.eventId}/cancel`,
    {
      reason: "The band is ill",
    },
    await stepUpToken(cancelled.salon.phone, cancelled.salon.token),
  );

  const waiting = await seedPublishedEvent("Advance Night", types);
  const payer = await namedBuyer("Tigist");
  const paidOrder = await placeOrder(waiting, payer.token, [{ name: "General", quantity: 2 }]);
  await payOrder(paidOrder.id, payer.token);
  await api(
    "POST",
    `/v1/orgs/${waiting.salon.orgId}/events/${waiting.eventId}/cancel`,
    {
      reason: "The hall is not safe",
    },
    await stepUpToken(waiting.salon.phone, waiting.salon.token),
  );
  // The shot of a cancellation that waits for the organizer's advance (the state is made by hand here).
  sql(
    `update events.lifecycle_actions set state = 'AWAITING_PREFUND', completed_at = null, shortfall_minor = 84000, ` +
      `refund_needed_minor = 100000 where event_id = '${waiting.eventId}' and kind = 'CANCEL'`,
  );

  const page = await (
    await browser.newContext({ locale: "en-US", timezoneId: "Africa/Addis_Ababa" })
  ).newPage();
  await page.waitForTimeout(31_000);
  const url = (event: typeof main, step: string, extra = "") =>
    `${WEB}/LANG/business/o/${event.salon.orgId}/events/${event.eventId}?step=${step}${extra}`;

  await signIn(page, main.salon.phone);
  await everyLook(page, url(main, "sales"), "sales");
  await everyLook(page, url(main, "attendees"), "attendees");
  await everyLook(page, url(main, "attendees", "&find=zzzz"), "attendees-none");
  await everyLook(page, url(main, "attendees", "&status=VALID&in=false"), "attendees-filtered");
  await everyLook(page, url(main, "attendees"), "attendees-take-back", async (p) => {
    await p
      .getByText(/Take back|ሻር/)
      .first()
      .click();
  });
  await everyLook(page, url(main, "attendees"), "attendees-download", async (p) => {
    await p.getByText(/Download the list|ዝርዝሩን አውርድ/).click();
  });
  await everyLook(page, url(main, "manage"), "manage");
  await everyLook(page, url(main, "manage"), "manage-cancel", async (p) => {
    await p.getByRole("button", { name: /Cancel…|ሰርዝ…/ }).click();
  });

  // Other organizers' events need their own sign-in.
  for (const [event, name] of [
    [quiet, "sales-empty"],
    [paused, "manage-paused"],
    [cancelled, "manage-cancelled"],
    [waiting, "manage-advance"],
  ] as const) {
    const context = await browser.newContext({ locale: "en-US", timezoneId: "Africa/Addis_Ababa" });
    const other = await context.newPage();
    await signIn(other, event.salon.phone);
    await everyLook(other, url(event, name === "sales-empty" ? "sales" : "manage"), name);
    await context.close();
  }
  await expect(page.locator("body")).toBeVisible();
});
