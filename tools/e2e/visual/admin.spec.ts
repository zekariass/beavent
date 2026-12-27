import { execSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import {
  api,
  seedPaidBooking,
  seedPaidSale,
  seedSalon,
  seedStaff,
  sql,
  stepUpToken,
} from "../tests/seed.ts";
import { codeCount, codeFor, sendCode, uniqueTag } from "../tests/support.ts";
import { signUp } from "../tests/events-support.ts";
import {
  acceptAndPay,
  addisDay,
  askForQuotes,
  newCustomer,
  seedVendor,
  sendQuote,
} from "../tests/vendors-support.ts";

const WEB = process.env.WEB_URL ?? "http://localhost:3000";
const ADMIN = `${WEB}/${process.env.ADMIN_PATH ?? "ops"}`;

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 800 };
const SCHEMES = ["light", "dark"] as const;
const LANGUAGES = ["am", "en"] as const;

const PAGES = [
  ["home", "/"],
  ["venues", "/venues"],
  ["events-review", "/marketplace/events"],
  ["vendor-bookings", "/vendor-bookings"],
  ["payouts", "/payouts"],
  ["refunds", "/refunds"],
  ["audit", "/audit"],
  ["audit-platform", "/audit?scope=platform"],
  ["privacy", "/privacy"],
] as const;

async function shot(page: Page, name: string) {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.screenshot({ path: `test-results/visual/${name}.png`, fullPage: true });
}

/** An event of a first-time organizer, submitted and left waiting for staff review. */
async function seedEventToReview(): Promise<void> {
  const salon = await seedSalon(`Review Night ${uniqueTag()}`);
  const base = `/v1/orgs/${salon.orgId}/events`;
  const title = `Jazz in the garden ${uniqueTag()}`;
  const event = await api(
    "POST",
    base,
    { title, category: "MUSIC", kind: "SINGLE", sourceLanguage: "en" },
    salon.token,
  );
  await api(
    "PUT",
    `${base}/${event.id}/translations/en`,
    { title, summary: "An evening of live music.", description: "Doors at six." },
    salon.token,
  );
  const start = new Date(Date.now() + 30 * 86_400_000);
  start.setUTCHours(16, 0, 0, 0);
  await api(
    "PUT",
    `${base}/${event.id}/schedule`,
    {
      startsAt: start.toISOString(),
      endsAt: new Date(start.getTime() + 3 * 3_600_000).toISOString(),
      timezone: "Africa/Addis_Ababa",
    },
    salon.token,
  );
  await api("PUT", `${base}/${event.id}/venue`, { locationId: salon.locationId }, salon.token);
  await api(
    "POST",
    `${base}/${event.id}/ticket-types`,
    { name: { en: "Open door" }, pricing: "FREE", priceMinor: 0, quantity: 50 },
    salon.token,
  );
  await api("POST", `${base}/${event.id}/submit`, {}, salon.token);
}

/** Something on every page: a refund to pay, a payout to approve, a vendor booking, a download and a deletion. */
async function seedQueues(): Promise<void> {
  await seedEventToReview();
  await seedPaidSale(`Payout salon ${uniqueTag()}`);

  const { booked } = await seedPaidBooking(`Refund salon ${uniqueTag()}`);
  await api(
    "POST",
    `/v1/me/appointments/${booked.id}/cancel`,
    { reason: "We moved the date" },
    booked.token,
  );

  const vendor = await seedVendor(`Lalibela Catering ${uniqueTag()}`);
  const customer = await newCustomer("Liya");
  const requestId = await askForQuotes(customer, addisDay(30), [vendor]);
  await acceptAndPay(customer, await sendQuote(vendor, requestId));

  for (const kind of ["data-exports", "deletion"]) {
    const person = await signUp();
    await api("POST", `/v1/me/${kind}`, {}, await stepUpToken(person.phone, person.token));
  }
}

/** A super admin for all markets (every page, and the audit log of every organization at once). */
async function seedSuperAdmin(): Promise<string> {
  const phone = await seedStaff("SUPER_ADMIN");
  execSync(`db/scripts/grant-staff-role.sh ${phone} SUPER_ADMIN`, {
    cwd: "../..",
    stdio: "ignore",
    env: {
      ...process.env,
      PGHOST: process.env.PGHOST ?? "localhost",
      PGPORT: process.env.PGPORT ?? "5433",
      PGUSER: process.env.PGUSER ?? "beavent",
      PGDATABASE: process.env.POSTGRES_DB ?? process.env.PGDATABASE ?? "beavent",
      PGPASSWORD: process.env.PGPASSWORD ?? "beavent",
    },
  });
  return phone;
}

test("admin console · the main pages", async ({ browser }) => {
  test.setTimeout(1_500_000);
  const staff = await seedSuperAdmin();
  await seedQueues();
  // The venue list is only filled by the console and the organizers: two rows are enough to see the table.
  for (const name of ["Millennium Hall", "Ghion Garden"]) {
    sql(
      `insert into tenant.places (name, kind, is_public_venue, country_code, city, landmark, timezone) ` +
        `values ('${name}', 'VENUE', true, 'ET', 'Addis Ababa', 'Near Meskel Square', 'Africa/Addis_Ababa')`,
    );
  }

  const context = await browser.newContext({
    locale: "en-US",
    timezoneId: "Africa/Addis_Ababa",
    viewport: DESKTOP,
  });
  const page = await context.newPage();
  await page.waitForTimeout(31_000); // a new sign-in code can be sent 30 seconds after the last one
  await page.goto(`${ADMIN}/sign-in`);
  await page.getByLabel(/Phone number or/).fill(staff);
  const seen = codeCount(staff);
  await sendCode(page.getByRole("button", { name: "Send code" }), staff);
  await page.getByLabel(/Code sent to/).fill(await codeFor(staff, seen));
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => !url.pathname.endsWith("/sign-in"));

  for (const language of LANGUAGES) {
    await context.addCookies([{ name: "bv_admin_lang", value: language, url: WEB }]);
    for (const scheme of SCHEMES) {
      await page.emulateMedia({ colorScheme: scheme });
      for (const [viewport, size] of [
        ["desktop", DESKTOP],
        ["phone", PHONE],
      ] as const) {
        await page.setViewportSize(size);
        for (const [name, path] of PAGES) {
          await page.goto(`${ADMIN}${path === "/" ? "" : path}`);
          await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
          await shot(page, `admin-${name}-${language}-${scheme}-${viewport}`);
          if (viewport === "desktop") {
            // A table must not need sideways scrolling at this width.
            for (const overflow of await page
              .locator("main table")
              .evaluateAll((tables) =>
                tables.map((table) => table.scrollWidth - table.parentElement!.clientWidth),
              ))
              expect
                .soft(overflow, `${name} ${language}: table scrolls sideways`)
                .toBeLessThanOrEqual(0);
          }
        }
      }
    }
  }
  await context.close();
});
