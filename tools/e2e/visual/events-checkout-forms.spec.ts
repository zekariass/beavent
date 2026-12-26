import { expect as baseExpect, test, type Page } from "@playwright/test";
import { api, sql } from "../tests/seed.ts";
import { guestOrderViaApi, seedPublishedEvent, signUp, WEB } from "../tests/events-support.ts";
import { codeCount, codeFor, sendCode } from "../tests/support.ts";

const expect = baseExpect.configure({ timeout: 60_000 });
test.use({ actionTimeout: 30_000 });
const STUB = process.env.ARIFPAY_STUB_URL ?? "http://localhost:8091";
const API = process.env.API_URL ?? "http://localhost:8080";
const SCHEMES = ["light", "dark"] as const;
const LANGUAGES = ["am", "en"] as const;
const PHONE = { width: 360, height: 740 };
const DESKTOP = { width: 1280, height: 800 };

async function shot(page: Page, name: string) {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.waitForTimeout(500);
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

/** A page in both languages and themes at desktop and phone width; `before` gets the page ready (types, opens). */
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
        await shot(page, `forms-${name}-${language}-${scheme}-${viewport}`);
      }
    }
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize(DESKTOP);
}

/** Pays a guest's order on ArifPay's stub (a guest has no account: the order's key opens it). */
async function payGuest(orderId: string, key: string) {
  const headers = { "Content-Type": "application/json", "X-Order-Key": key };
  const started = await (
    await fetch(`${API}/v1/public/event-orders/${orderId}/payment`, {
      method: "POST",
      headers,
      body: JSON.stringify({ language: "en" }),
    })
  ).json();
  const sessionId = new URL(started.redirectUrl).pathname.split("/").pop();
  await fetch(`${STUB}/__stub/sessions/${sessionId}/complete`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status: "SUCCESS", notify: false }),
  });
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const order = await (
      await fetch(`${API}/v1/public/event-orders/${orderId}/payment/check`, {
        method: "POST",
        headers,
      })
    ).json();
    if (order.status === "CONFIRMED") return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`order ${orderId} was not confirmed`);
}

/**
 * Plan 6.4 screens: the organizer's checkout step (questions, access codes and add-ons: empty, listed, editing), the
 * people-coming list with answers and what to hand over, the cap on early online sales; and the buyer's event page with
 * an access code (open, wrong, unlocked), add-ons, the questions and names, the order with what to collect, and sales
 * paused. Both languages and themes at phone and desktop width.
 */
test("events checkout forms · questions, codes, add-ons and the cap, both languages, both themes", async ({
  browser,
}) => {
  test.setTimeout(2_400_000);
  const main = await seedPublishedEvent("Courtyard Gala", [
    { name: "General", priceMinor: 50_000, quantity: 100, attendeeDetails: true },
    { name: "Sponsor table", pricing: "FREE", quantity: 5, visibility: "HIDDEN" },
    { name: "Press pass", pricing: "FREE", quantity: 5, visibility: "HIDDEN" },
  ]);
  const base = `/v1/orgs/${main.salon.orgId}/events/${main.eventId}`;
  const token = main.salon.token;
  const how = await api(
    "POST",
    `${base}/questions`,
    {
      label: { en: "How did you hear about us?", am: "ስለ እኛ እንዴት ሰሙ?" },
      scope: "ORDER",
      kind: "TEXT",
      required: true,
    },
    token,
  );
  const size = await api(
    "POST",
    `${base}/questions`,
    {
      label: { en: "T-shirt size", am: "የቲሸርት መጠን" },
      scope: "ATTENDEE",
      kind: "CHOICE",
      required: true,
      choices: [
        { label: { en: "Small", am: "ትንሽ" } },
        { label: { en: "Medium", am: "መካከለኛ" } },
        { label: { en: "Large", am: "ትልቅ" } },
      ],
    },
    token,
  );
  await api(
    "POST",
    `${base}/questions`,
    {
      label: { en: "Anything we should know about food?", am: "ስለ ምግብ ልናውቀው የሚገባ ነገር አለ?" },
      scope: "ATTENDEE",
      kind: "TEXT",
      required: false,
    },
    token,
  );
  await api(
    "POST",
    `${base}/access-codes`,
    {
      code: "VIPGUEST",
      label: "Sponsor's guests",
      maxUses: 20,
      ticketTypeIds: [main.types["Sponsor table"]],
    },
    token,
  );
  await api(
    "POST",
    `${base}/access-codes`,
    {
      code: "PRESS2026",
      label: "Press",
      status: "ACTIVE",
      validUntil: new Date(Date.now() + 30 * 86_400_000).toISOString(),
      ticketTypeIds: [main.types["Press pass"], main.types["Sponsor table"]],
    },
    token,
  );
  const shirt = await api(
    "POST",
    `${base}/extras`,
    {
      name: { en: "T-shirt", am: "ቲሸርት" },
      description: { en: "Soft cotton, printed for the night.", am: "ለምሽቱ የታተመ ለስላሳ ጥጥ።" },
      pickupNote: { en: "Merch desk by the main gate", am: "ከዋናው በር አጠገብ ያለው የእቃ መስጫ ጠረጴዛ" },
      priceMinor: 30_000,
      quantity: 10,
      maxPerOrder: 2,
    },
    token,
  );
  await api(
    "POST",
    `${base}/extras`,
    {
      name: { en: "Drinks voucher", am: "የመጠጥ ቫውቸር" },
      pickupNote: { en: "Any bar", am: "በማንኛውም ባር" },
      priceMinor: 10_000,
      quantity: 2,
    },
    token,
  );
  // Two orders: one paid with its answers and an add-on, so the list and the order page have something to show.
  const first = await guestOrderViaApi(
    main,
    [{ ticketTypeId: main.types["General"]!, quantity: 2 }],
    "Meron Tesfaye",
    {
      extras: [{ extraId: shirt.id, quantity: 1 }],
      holders: [
        { ticketTypeId: main.types["General"]!, unit: 1, name: "Meron Tesfaye" },
        { ticketTypeId: main.types["General"]!, unit: 2, name: "Hana Girma" },
      ],
      answers: [
        { questionId: how.id, text: "A friend sent the link" },
        {
          questionId: size.id,
          ticketTypeId: main.types["General"],
          unit: 1,
          choiceKey: size.choices[0].key,
        },
        {
          questionId: size.id,
          ticketTypeId: main.types["General"],
          unit: 2,
          choiceKey: size.choices[2].key,
        },
      ],
    },
  );
  await payGuest(first.id, first.key);
  const waiting = await guestOrderViaApi(
    main,
    [{ ticketTypeId: main.types["General"]!, quantity: 1 }],
    "Dawit Alemu",
    {
      extras: [{ extraId: shirt.id, quantity: 2 }],
      holders: [{ ticketTypeId: main.types["General"]!, unit: 1, name: "Dawit Alemu" }],
      answers: [
        { questionId: how.id, text: "Radio" },
        {
          questionId: size.id,
          ticketTypeId: main.types["General"],
          unit: 1,
          choiceKey: size.choices[1].key,
        },
      ],
    },
  );

  // An event that has nothing of it all, to show the empty states; and one at its cap.
  const bare = await seedPublishedEvent("Quiet Night", [
    { name: "General", pricing: "FREE", quantity: 20 },
  ]);
  const capped = await seedPublishedEvent("Capped Night", [
    { name: "General", priceMinor: 50_000, quantity: 20 },
    { name: "Friends", pricing: "FREE", quantity: 5 },
  ]);
  sql(
    `insert into trust.risk_profiles (org_id, max_outstanding_receivable_minor, currency_code) values ('${capped.salon.orgId}', 50000, 'ETB')`,
  );
  const stranger = await signUp();
  await api(
    "POST",
    "/v1/me/event-orders",
    {
      organizerSlug: capped.salon.orgSlug,
      eventSlug: capped.slug,
      items: [{ ticketTypeId: capped.types["General"], quantity: 1 }],
    },
    stranger.token,
  );

  // --- the console -----------------------------------------------------------------------------------------------
  const admin = await (
    await browser.newContext({ locale: "en-US", timezoneId: "Africa/Addis_Ababa" })
  ).newPage();
  await admin.waitForTimeout(31_000);
  await signIn(admin, main.salon.phone);
  const console_ = (event: typeof main, step: string, extra = "") =>
    `${WEB}/LANG/business/o/${event.salon.orgId}/events/${event.eventId}?step=${step}${extra}`;

  await everyLook(admin, console_(main, "checkout", "&part=questions"), "questions");
  await everyLook(
    admin,
    console_(main, "checkout", `&part=questions&item=${size.id}`),
    "question-choice",
  );
  await everyLook(admin, console_(main, "checkout", "&part=questions&item=new"), "question-new");
  await everyLook(admin, console_(main, "checkout", "&part=codes"), "codes");
  await everyLook(admin, console_(main, "attendees"), "attendees");
  await everyLook(admin, console_(main, "checkout", "&part=extras"), "extras");
  await everyLook(admin, console_(main, "checkout", `&part=extras&item=${shirt.id}`), "extra-edit");
  await everyLook(admin, console_(bare, "checkout", "&part=questions"), "questions-empty");
  await everyLook(admin, console_(bare, "checkout", "&part=codes"), "codes-empty");
  await everyLook(admin, console_(bare, "checkout", "&part=extras"), "extras-empty");
  await everyLook(admin, console_(main, "sales"), "sales-cap");

  // The cap reached is a different organizer: sign in as them (a number is asked for a code once in 30 seconds).
  const cappedAdmin = await (
    await browser.newContext({ locale: "en-US", timezoneId: "Africa/Addis_Ababa" })
  ).newPage();
  await cappedAdmin.waitForTimeout(31_000);
  await signIn(cappedAdmin, capped.salon.phone);
  await everyLook(cappedAdmin, console_(capped, "sales"), "sales-cap-reached");

  // --- the buyer -------------------------------------------------------------------------------------------------
  const context = await browser.newContext({
    locale: "en-US",
    timezoneId: "Africa/Addis_Ababa",
  });
  await context.addCookies(
    [first, waiting].map((o) => ({ name: o.cookie, value: o.key, url: WEB })),
  );
  const page = await context.newPage();
  const url = (path: string) => `${WEB}/LANG${path}`;
  const mainPath = main.path("LANG").replace("/LANG", "");

  // The list, with the code field closed and opened, a wrong code, and the page a link with the code opens.
  await everyLook(page, url(`${mainPath}#tickets`), "buyer-tickets");
  await everyLook(page, url(`${mainPath}#tickets`), "buyer-code-open", async (p) => {
    await p.getByRole("button", { name: /\?$/ }).first().click();
  });
  await everyLook(page, url(`${mainPath}?code=NOT-A-CODE#tickets`), "buyer-code-wrong");
  await everyLook(page, url(`${mainPath}?code=VIPGUEST#tickets`), "buyer-code-unlocked");

  // A choice, then the questions.
  const choose = async (p: Page) => {
    await p.locator("#tickets [role=group]").first().getByRole("button").nth(1).click();
    await p.locator("#tickets [role=group]").first().getByRole("button").nth(1).click();
    // A second ticket type shows only when one is on sale to everyone (the hidden one needs its code).
    const second = p.locator("#tickets [role=group]").nth(1);
    if ((await second.count()) > 0) await second.getByRole("button").nth(1).click();
    await expect(p.locator("#tickets [role=status] .animate-pulse")).toHaveCount(0);
  };
  // (No typed code from here on: the API allows 30 code tries per address in ten minutes, and every look is a try.)
  await everyLook(page, url(`${mainPath}#tickets`), "buyer-extras", choose);
  await everyLook(page, url(`${mainPath}#tickets`), "buyer-questions", async (p) => {
    await choose(p);
    await p.locator("#tickets button.bg-brand-gradient").click();
    await expect(p.locator("#tickets fieldset")).toBeVisible();
  });

  // The order, waiting and confirmed, with what to collect.
  for (const [what, order] of [
    ["buyer-order-confirmed", first],
    ["buyer-order-waiting", waiting],
  ] as const) {
    await everyLook(page, url(`/tickets/order/${order.id}`), what, async (p) => {
      await expect(p.getByRole("status").first()).toBeVisible();
    });
  }

  // Sales paused for the cap, and a free ticket still there.
  await everyLook(page, url(`${capped.path("LANG").replace("/LANG", "")}#tickets`), "buyer-paused");
  await context.close();
  expect(true).toBe(true);
});
