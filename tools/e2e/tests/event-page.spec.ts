import { execSync } from "node:child_process";
import { expect, test } from "@playwright/test";
import { api, seedSalon } from "./seed.ts";
import { codeFor, newPhone, uniqueTag } from "./support.ts";

const WEB = process.env.WEB_URL ?? "http://localhost:3000";

/** A moderator (a new account given the role in the database), as `listOnMarketplace` does for ops staff. */
async function moderatorToken(): Promise<string> {
  const phone = newPhone();
  const first = await api("POST", "/v1/auth/otp/request", {
    phone,
    purpose: "SIGN_IN",
    clientApp: "MOBILE_APP",
    channel: "SMS",
  });
  await api("POST", "/v1/auth/otp/verify", {
    challengeId: first.challengeId,
    code: await codeFor(phone),
  });
  execSync(`db/scripts/grant-staff-role.sh ${phone} MODERATOR ET`, {
    cwd: "../..",
    stdio: "ignore",
    env: {
      ...process.env,
      PGHOST: process.env.PGHOST ?? "localhost",
      PGPORT: process.env.PGPORT ?? "5433",
      PGUSER: process.env.PGUSER ?? "beavent",
      PGDATABASE: process.env.PGDATABASE ?? "beavent",
      PGPASSWORD: process.env.PGPASSWORD ?? "beavent",
    },
  });
  await new Promise((resolve) => setTimeout(resolve, 31_000));
  const second = await api("POST", "/v1/auth/otp/request", {
    phone,
    purpose: "SIGN_IN",
    clientApp: "ADMIN_CONSOLE",
    channel: "SMS",
  });
  const { accessToken } = await api("POST", "/v1/auth/otp/verify", {
    challengeId: second.challengeId,
    code: await codeFor(phone, 1),
  });
  return accessToken;
}

/**
 * Plan step 6.1 (slice 3): a published event has a public page in both languages, is found in search under Events,
 * and shows on its organizer's page. Needs the API and the web app (and `psql`, like the marketplace tests).
 */
test("a published event has a public page, is found in search and shows on its organizer's page", async ({
  page,
}) => {
  test.setTimeout(300_000);
  const salon = await seedSalon(`Jazzhouse ${uniqueTag()}`);
  const base = `/v1/orgs/${salon.orgId}/events`;
  const title = `Courtyard Jazz ${uniqueTag()}`;
  const event = await api(
    "POST",
    base,
    { title, category: "MUSIC", kind: "SINGLE", sourceLanguage: "en" },
    salon.token,
  );
  await api(
    "PUT",
    `${base}/${event.id}/translations/en`,
    {
      title,
      summary: "An evening of live jazz in the courtyard.",
      description: "First paragraph.\n\nSecond paragraph.",
    },
    salon.token,
  );
  await api(
    "PUT",
    `${base}/${event.id}/translations/am`,
    { title: "የግቢ ጃዝ ምሽት", summary: "በግቢው ውስጥ የቀጥታ ጃዝ ምሽት።" },
    salon.token,
  );
  const start = new Date(Date.now() + 14 * 86_400_000);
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
    "PUT",
    `${base}/${event.id}/content`,
    {
      faqs: [
        {
          question: { en: "Can I bring a child?" },
          answer: { en: "Yes, until 20:00." },
        },
      ],
    },
    salon.token,
  );
  // Two ticket types: a paid one with an early-bird price and a free one.
  await api(
    "POST",
    `${base}/${event.id}/ticket-types`,
    {
      name: { en: "Regular", am: "መደበኛ" },
      pricing: "PAID",
      priceMinor: 50_000,
      quantity: 100,
      phases: [{ name: { en: "Early bird" }, priceMinor: 40_000, quantityLimit: 10 }],
    },
    salon.token,
  );
  await api(
    "POST",
    `${base}/${event.id}/ticket-types`,
    { name: { en: "Student" }, pricing: "FREE", priceMinor: 0, quantity: 5 },
    salon.token,
  );
  await api("POST", `${base}/${event.id}/submit`, {}, salon.token);

  // Not public while it waits for review.
  expect((await page.request.get(`${WEB}/en/e/${salon.orgSlug}/${event.slug}`)).status()).toBe(404);

  await api(
    "POST",
    `/v1/admin/events/${event.id}/decision`,
    { decision: "APPROVE", reason: "Clear and complete." },
    await moderatorToken(),
  );

  // The page, in English and in Amharic.
  await page.goto(`${WEB}/en/e/${salon.orgSlug}/${event.slug}`);
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
  await expect(page.getByText("An evening of live jazz in the courtyard.")).toBeVisible();
  await expect(page.getByText(/7:00 PM/)).toBeVisible();
  // The tickets, with the early-bird price and how many are left of the small one.
  await expect(page.getByRole("heading", { name: "Tickets", level: 2 })).toBeVisible();
  await expect(page.getByText("Regular")).toBeVisible();
  await expect(page.getByText("Br 400")).toBeVisible();
  await expect(page.getByText("Early bird")).toBeVisible();
  await expect(page.getByText("Student")).toBeVisible();
  await expect(page.getByText("Only 5 left")).toBeVisible();
  // Both types can be bought (the steppers are there); the checkout itself is tested in events-checkout.spec.ts.
  await expect(page.getByRole("button", { name: "More: Regular" })).toBeVisible();
  await expect(page.getByRole("button", { name: "More: Student" })).toBeVisible();
  await page.getByText("Can I bring a child?").click();
  await expect(page.getByText("Yes, until 20:00.")).toBeVisible();
  await page.goto(`${WEB}/am/e/${salon.orgSlug}/${event.slug}`);
  await expect(page.getByRole("heading", { name: "የግቢ ጃዝ ምሽት", level: 1 })).toBeVisible();

  // Search finds it under Events, and the row opens the page.
  await page.goto(`${WEB}/en/search?scope=events&q=${encodeURIComponent(title)}`);
  await expect(
    page.getByRole("navigation", { name: "What to search" }).getByRole("link", { name: "Events" }),
  ).toHaveAttribute("aria-current", "page");
  // The row of this event: other events on the stack have similar titles, so it is picked by where it goes.
  await page.locator(`a[href$="/e/${salon.orgSlug}/${event.slug}"]`).first().click();
  await expect(page).toHaveURL(new RegExp(`/en/e/${salon.orgSlug}/${event.slug}$`));

  // The organizer's page lists it.
  await page.goto(`${WEB}/en/b/${salon.orgSlug}`);
  await expect(page.getByRole("heading", { name: "Upcoming events" })).toBeVisible();
  await expect(page.getByRole("link", { name: title })).toBeVisible();
});
