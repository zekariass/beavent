import { readFileSync } from "node:fs";
import { expect as baseExpect, test, type Page } from "@playwright/test";
import { api, sql, stepUpToken } from "../tests/seed.ts";
import {
  guestOrderViaApi,
  seedPublishedEvent,
  signUp,
  ticketsOf,
  WEB,
} from "../tests/events-support.ts";

const expect = baseExpect.configure({ timeout: 60_000 });
test.use({ actionTimeout: 30_000 });
const API = process.env.API_URL ?? "http://localhost:8080";
const SCHEMES = ["light", "dark"] as const;
const LANGUAGES = [
  ["am", "am-ET"],
  ["en", "en-US"],
] as const;
const PHONE = { width: 360, height: 740 };
const DESKTOP = { width: 1280, height: 800 };

async function open(page: Page, url: string) {
  await page.goto("about:blank");
  await page.goto(url);
}

async function shot(page: Page, name: string) {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.waitForTimeout(500);
  await page.screenshot({ path: `test-results/visual/${name}.png`, fullPage: true });
}

async function textTo(phone: string, containing: RegExp): Promise<RegExpMatchArray> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const lines = readFileSync(process.env.API_LOG ?? "", "utf8")
      .split("\n")
      .filter((l) => l.includes(`to ${phone}]`))
      .reverse();
    for (const line of lines) {
      const found = line.match(containing);
      if (found) return found;
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`no message to ${phone} matching ${containing}`);
}

const named = async (first: string) => {
  const who = await signUp();
  await api("PATCH", "/v1/me", { firstName: first }, who.token);
  return who;
};

/**
 * Plan 6.5 (the web wallet): the ticket list (upcoming with an offer waiting, past, empty, signed out), the ticket page
 * in each state (valid, offer waiting, form open, given away, taken back, used, offline), the recipient's page (the offer,
 * run out, taken back, signed out) and a guest's tickets, in both languages and themes at phone and desktop width.
 */
test("tickets wallet · web, both languages, both themes", async ({ browser }) => {
  test.setTimeout(1_800_000);
  const main = await seedPublishedEvent("Wallet Jazz", [
    { name: "General", pricing: "FREE", quantity: 100 },
    { name: "Table for 4", pricing: "FREE", quantity: 5, admissions: 4 },
  ]);
  const listed = await ticketsOf(main);
  const place = (token: string, type: string, quantity: number) =>
    api(
      "POST",
      "/v1/me/event-orders",
      {
        organizerSlug: main.salon.orgSlug,
        eventSlug: main.slug,
        occurrenceId: listed.occurrenceId,
        items: [{ ticketTypeId: main.types[type]!, quantity }],
      },
      token,
    );
  const tickets = async (token: string) =>
    (await api("GET", "/v1/me/tickets", undefined, token)).items as {
      id: string;
      serial: string;
      status: string;
    }[];

  const hana = await named("Hana");
  const kebede = await named("Kebede");
  const selam = await named("Selam");
  const empty = await named("Meron");

  // Hana holds: two General (one waiting to be accepted, one valid), a table for 4 (4 tickets), one taken back, one given away.
  await place(hana.token, "General", 4);
  await place(hana.token, "Table for 4", 1);
  const held = await tickets(hana.token);
  const [valid, waiting, away, taken] = held.slice(0, 4) as [
    (typeof held)[number],
    (typeof held)[number],
    (typeof held)[number],
    (typeof held)[number],
  ];
  const toKebede = async (id: string) => {
    const offer = await api(
      "POST",
      `/v1/me/tickets/${id}/transfers`,
      { phone: kebede.phone, language: "en" },
      hana.token,
    );
    return offer.id as string;
  };
  // Given away: offered to Kebede and accepted.
  const awayOffer = await toKebede(away.id);
  await api("POST", `/v1/me/ticket-transfers/${awayOffer}/accept`, {}, kebede.token);
  // Waiting: offered to a number nobody has an account for.
  const strangerPhone = `+2519${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
  const waitingOffer = await api(
    "POST",
    `/v1/me/tickets/${waiting.id}/transfers`,
    { phone: strangerPhone, language: "en" },
    hana.token,
  );
  // Taken back by the organizer.
  await api(
    "POST",
    `/v1/orgs/${main.salon.orgId}/events/${main.eventId}/tickets/${taken.id}/void`,
    { reason: "Duplicate" },
    await stepUpToken(main.salon.phone, main.salon.token),
  );
  // Offered to Hana by Selam (an account Hana's verified number names), then one that ran out and one taken back.
  await place(selam.token, "General", 3);
  const [s1, s2, s3] = (await tickets(selam.token)) as unknown as [
    { id: string },
    { id: string },
    { id: string },
  ];
  const offerTo = async (id: string, language = "en") =>
    (
      await api(
        "POST",
        `/v1/me/tickets/${id}/transfers`,
        { phone: hana.phone, language },
        selam.token,
      )
    ).id as string;
  const incoming = await offerTo(s1.id);
  const ranOut = await offerTo(s2.id);
  sql(
    `update events.ticket_transfers set expires_at = now() - interval '1 minute' where id = '${ranOut}'`,
  );
  const tookBack = await offerTo(s3.id);
  await api("POST", `/v1/me/ticket-transfers/${tookBack}/cancel`, undefined, selam.token);

  // One with a code, for a person with no account at all: the sign-in view of the link.
  const codeLink = await textTo(
    strangerPhone,
    /\/tickets\/transfer\/([0-9a-f-]{36})#c=([A-Za-z0-9_-]+)/,
  );

  // A used ticket: another date that is open now, scanned by a paired device.
  const doorEvent = await seedPublishedEvent("Wallet Door", [
    { name: "General", pricing: "FREE", quantity: 20 },
  ]);
  const doorListed = await ticketsOf(doorEvent);
  sql(
    `update events.occurrences set starts_at = now() - interval '1 hour', ends_at = now() + interval '3 hours' where id = '${doorListed.occurrenceId}'`,
  );
  await api(
    "POST",
    "/v1/me/event-orders",
    {
      organizerSlug: doorEvent.salon.orgSlug,
      eventSlug: doorEvent.slug,
      occurrenceId: doorListed.occurrenceId,
      items: [{ ticketTypeId: doorEvent.types.General!, quantity: 1 }],
    },
    hana.token,
  );
  const usedTicket = (await tickets(hana.token)).find(
    (t) => !held.some((h) => h.id === t.id) && t.status === "VALID",
  )!;
  const usedFull = await api("GET", `/v1/me/tickets/${usedTicket.id}`, undefined, hana.token);
  const device = await api(
    "POST",
    `/v1/orgs/${doorEvent.salon.orgId}/events/${doorEvent.eventId}/devices`,
    { name: "Gate", offlineEnabled: true },
    doorEvent.salon.token,
  );
  const paired = await api("POST", "/v1/door/pair", {
    code: device.pairingCode,
    installationId: `visual-${Date.now()}`,
    platform: "ANDROID",
  });
  const scanned = await fetch(`${API}/v1/door/scans`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Device ${paired.credential}` },
    body: JSON.stringify({
      scans: [
        {
          clientScanId: crypto.randomUUID(),
          qr: usedFull.qrSecret,
          scannedAt: new Date().toISOString(),
          direction: "IN",
          offline: false,
        },
      ],
    }),
  });
  expect(scanned.ok).toBe(true);

  // A guest's tickets.
  const guest = await guestOrderViaApi(main, [{ ticketTypeId: main.types.General!, quantity: 2 }]);
  const guestTickets = (
    await (
      await fetch(`${API}/v1/public/event-orders/${guest.id}/tickets`, {
        headers: { "X-Order-Key": guest.key },
      })
    ).json()
  ).items as { id: string }[];
  const guestLink = await textTo(
    guest.phone,
    /\/tickets\/open#o=([0-9a-f-]{36})&k=([A-Za-z0-9_-]+)/,
  );

  for (const [language, locale] of LANGUAGES) {
    for (const scheme of SCHEMES) {
      const as = async (token: string | null) => {
        const context = await browser.newContext({
          locale,
          colorScheme: scheme,
          timezoneId: "Africa/Addis_Ababa",
        });
        if (token) await context.addCookies([{ name: "bv_web_access", value: token, url: WEB }]);
        return { context, page: await context.newPage() };
      };
      const sizes = [
        ["desktop", DESKTOP],
        ["phone", PHONE],
      ] as const;
      const name = (what: string, size: string) => `tickets-${what}-${language}-${scheme}-${size}`;

      const me = await as(hana.token);
      for (const [size, viewport] of sizes) {
        await me.page.setViewportSize(viewport);
        await open(me.page, `${WEB}/${language}/account/tickets`);
        await expect(me.page.locator("h1")).toBeVisible();
        await shot(me.page, name("wallet", size));
        await open(me.page, `${WEB}/${language}/account/tickets?tab=past`);
        await shot(me.page, name("wallet-past", size));
        await open(me.page, `${WEB}/${language}/account/tickets/${valid.id}`);
        await expect(me.page.getByRole("img").first()).toBeVisible();
        await shot(me.page, name("ticket", size));
        await open(me.page, `${WEB}/${language}/account/tickets/${waiting.id}`);
        await shot(me.page, name("ticket-waiting", size));
        await open(me.page, `${WEB}/${language}/account/tickets/${away.id}`);
        await shot(me.page, name("ticket-away", size));
        await open(me.page, `${WEB}/${language}/account/tickets/${taken.id}`);
        await shot(me.page, name("ticket-taken", size));
        await open(me.page, `${WEB}/${language}/account/tickets/${usedTicket.id}`);
        await shot(me.page, name("ticket-used", size));
        // The form, then offline.
        await open(me.page, `${WEB}/${language}/account/tickets/${valid.id}`);
        await me.page
          .getByRole("button", { name: language === "am" ? "ለሌላ ሰው ይስጡ" : "Give to someone else" })
          .click();
        await shot(me.page, name("transfer-form", size));
        await me.context.setOffline(true);
        await me.page.waitForTimeout(400);
        await shot(me.page, name("ticket-offline", size));
        await me.context.setOffline(false);
        // The recipient's views (Hana is named by Selam's offers).
        await open(me.page, `${WEB}/${language}/tickets/transfer/${incoming}`);
        await expect(me.page.getByRole("button").first()).toBeVisible();
        await shot(me.page, name("offer", size));
        await open(me.page, `${WEB}/${language}/tickets/transfer/${ranOut}`);
        await shot(me.page, name("offer-expired", size));
        await open(me.page, `${WEB}/${language}/tickets/transfer/${tookBack}`);
        await shot(me.page, name("offer-cancelled", size));
        await open(me.page, `${WEB}/${language}/tickets/transfer/${waitingOffer.id}`);
        await shot(me.page, name("offer-sender", size));
      }
      await me.context.close();

      const none = await as(empty.token);
      await none.page.setViewportSize(PHONE);
      await open(none.page, `${WEB}/${language}/account/tickets`);
      await shot(none.page, name("wallet-empty", "phone"));
      await none.context.close();

      const out = await as(null);
      for (const [size, viewport] of sizes) {
        await out.page.setViewportSize(viewport);
        await open(out.page, `${WEB}/${language}/account/tickets`);
        await shot(out.page, name("wallet-signedout", size));
        await open(out.page, `${WEB}/${language}/tickets/transfer/${codeLink[1]}#c=${codeLink[2]}`);
        await shot(out.page, name("offer-signedout", size));
      }
      await out.context.close();

      const visitor = await as(null);
      await visitor.page.goto(
        `${WEB}/${language}/tickets/open#o=${guestLink[1]}&k=${guestLink[2]}`,
      );
      await visitor.page.waitForURL(/\/tickets$/);
      for (const [size, viewport] of sizes) {
        await visitor.page.setViewportSize(viewport);
        await open(visitor.page, `${WEB}/${language}/tickets/order/${guest.id}/tickets`);
        await shot(visitor.page, name("guest-list", size));
        await open(
          visitor.page,
          `${WEB}/${language}/tickets/order/${guest.id}/tickets/${guestTickets[0]!.id}`,
        );
        await shot(visitor.page, name("guest-ticket", size));
      }
      await open(
        visitor.page,
        `${WEB}/${language}/tickets/open#o=${guestLink[1]}&k=wrong-wrong-wrong-wrong-wrong`,
      );
      await expect(visitor.page.locator("h1")).toBeVisible();
      await shot(visitor.page, name("open-error", "phone"));
      await visitor.context.close();
    }
  }
});
