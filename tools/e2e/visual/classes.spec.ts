import { expect as baseExpect, test, type Page } from "@playwright/test";
import { api, deskBook, seedSalon, stepUpToken, type SeededSalon } from "../tests/seed.ts";
import { moderatorToken } from "../tests/events-support.ts";
import { codeCount, codeFor } from "../tests/support.ts";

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
  await page.getByRole("button", { name: "Send code" }).click();
  await page.getByLabel(/Code sent to/).fill(await codeFor(phone, seen));
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => !url.pathname.endsWith("/sign-in"));
}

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
        await shot(page, `class-${name}-${language}-${scheme}-${viewport}`);
      }
    }
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize(DESKTOP);
}

const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

/** A class of the salon: weekly pattern, instructor and room held, written in both languages, on sale when asked. */
async function seedClass(salon: SeededSalon, title: string, from: string, publish: boolean) {
  const base = `/v1/orgs/${salon.orgId}/events`;
  const event = await api(
    "POST",
    base,
    { title, category: "SPORTS", kind: "CLASS_SERIES", sourceLanguage: "en" },
    salon.token,
  );
  await api(
    "PUT",
    `${base}/${event.id}/translations/en`,
    { title, summary: "Slow stretching to start the day.", description: "Bring a mat." },
    salon.token,
  );
  await api(
    "PUT",
    `${base}/${event.id}/translations/am`,
    { title: "የጠዋት ዮጋ", summary: "ቀኑን በቀስታ ለመጀመር።" },
    salon.token,
  );
  await api(
    "PUT",
    `${base}/${event.id}/pattern`,
    {
      frequency: "DAILY",
      startsOn: from,
      count: 6,
      timezone: "Africa/Addis_Ababa",
      startTime: "10:00",
      durationMinutes: 60,
    },
    salon.token,
  );
  return event as { id: string; slug: string };
}

test("classes · the class step, a clash, a substitute and the public page, both languages and themes", async ({
  browser,
}) => {
  test.setTimeout(1_800_000);
  const salon = await seedSalon(`Classes ${Date.now().toString(36)}`);
  const base = `/v1/orgs/${salon.orgId}/events`;
  const studio = await api(
    "POST",
    `/v1/orgs/${salon.orgId}/resources`,
    { locationId: salon.locationId, name: "Studio", kind: "ROOM", units: 1, capacity: 12 },
    salon.token,
  );
  await api(
    "POST",
    `/v1/orgs/${salon.orgId}/resources`,
    { locationId: salon.locationId, name: "Small room", kind: "ROOM", units: 1, capacity: 6 },
    salon.token,
  );
  const second = await api(
    "POST",
    `/v1/orgs/${salon.orgId}/staff`,
    {
      displayName: "Sara",
      locationIds: [salon.locationId],
      serviceIds: [salon.serviceId],
      sortOrder: 5,
    },
    salon.token,
  );

  // The class on sale: weekly dates, the instructor and room held, one date taught by a substitute.
  const live = await seedClass(salon, `Morning yoga ${Date.now().toString(36)}`, day(20), true);
  await api(
    "PUT",
    `${base}/${live.id}/class`,
    {
      locationId: salon.locationId,
      instructorStaffId: salon.staffId,
      roomResourceId: studio.id,
      capacity: 12,
    },
    salon.token,
  );
  await api(
    "POST",
    `${base}/${live.id}/ticket-types`,
    { name: { en: "Drop-in", am: "አንድ ቀን" }, pricing: "PAID", priceMinor: 30_000, quantity: 12 },
    salon.token,
  );
  await api("POST", `${base}/${live.id}/submit`, {}, salon.token);
  await api(
    "POST",
    `/v1/admin/events/${live.id}/decision`,
    { decision: "APPROVE", reason: "Clear and complete." },
    await moderatorToken(),
  );
  const view = await api("GET", `${base}/${live.id}/class`, undefined, salon.token);
  await api(
    "PUT",
    `${base}/${live.id}/class/dates/${view.dates[2].occurrenceId}`,
    { instructorStaffId: second.id },
    salon.token,
  );
  await api(
    "POST",
    `${base}/${live.id}/cancel`,
    { occurrenceId: view.dates[4].occurrenceId, reason: "The studio is closed." },
    await stepUpToken(salon.phone, salon.token),
  );
  const organizer = salon.orgSlug;

  // A draft class whose instructor has an appointment at its first date: saving it is refused with what clashes.
  const draft = await seedClass(
    salon,
    `Evening stretch ${Date.now().toString(36)}`,
    day(27),
    false,
  );
  await deskBook(salon, `${day(27)}T07:00:00Z`, "Meron");
  // A draft with nothing set yet.
  const empty = await seedClass(salon, `Pilates ${Date.now().toString(36)}`, day(34), false);

  const context = await browser.newContext({ locale: "en-US", timezoneId: "Africa/Addis_Ababa" });
  const page = await context.newPage();
  await page.waitForTimeout(31_000);
  await signIn(page, salon.phone);
  const step = (id: string) => `${WEB}/LANG/business/o/${salon.orgId}/events/${id}?step=venue`;

  await everyLook(page, step(empty.id), "step-empty");
  await everyLook(page, step(live.id), "step-live");
  await everyLook(page, step(live.id), "step-date-change", async (p) => {
    await p.locator("summary").nth(1).click();
  });
  await everyLook(page, step(draft.id), "step-clash", async (p) => {
    await p.waitForLoadState("networkidle"); // the form is hydrated before it is filled in
    await p.locator("select[name=locationId]").selectOption({ index: 1 });
    await p.locator("select[name=instructorStaffId]").selectOption({ index: 1 });
    await p.locator("select[name=roomResourceId]").selectOption({ index: 1 });
    await p.locator("input[name=capacity]").fill("5");
    await p.locator("button[name=intent][value=save]").click();
    await expect(p.getByText(/Not saved|አልተቀመጠም/)).toBeVisible();
  });
  await everyLook(page, `${WEB}/LANG/business/o/${salon.orgId}/events/new`, "new", async (p) => {
    await p.locator("label:has(input[name=kind][value=CLASS_SERIES])").click();
  });
  await context.close();

  const visitor = await (await browser.newContext({ locale: "en-US" })).newPage();
  await everyLook(visitor, `${WEB}/LANG/e/${organizer}/${live.slug}`, "public");
  await everyLook(
    visitor,
    `${WEB}/LANG/e/${organizer}/${live.slug}?date=${view.dates[2].occurrenceId}`,
    "public-substitute",
  );
  expect(draft.id).not.toEqual(live.id);
});
