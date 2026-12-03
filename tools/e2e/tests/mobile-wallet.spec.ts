import { expect as baseExpect, test } from "@playwright/test";
import { seedPublishedEvent, ticketsOf } from "./events-support.ts";
import { api } from "./seed.ts";
import { openAs, person, readQr, savedKeys, savedText } from "./wallet-support.ts";

const MOBILE = process.env.MOBILE_URL ?? "http://localhost:19006";

// The Expo dev server compiles each screen the first time it is opened, which can take a while.
const expect = baseExpect.configure({ timeout: 60_000 });
test.use({ actionTimeout: 60_000 });

/**
 * Plan 6.5, the ticket wallet in the consumer app (web build): free tickets bought through the API show in Bookings; a
 * ticket opens as a pass with its QR code (decoded back to the secret the API holds); with the connection cut the pass
 * still opens from the phone and says it is offline; a ticket given away while the phone was offline is corrected on the
 * next refresh, with its old code erased from the phone; an offer sent to someone appears in their Bookings and is
 * accepted there; signing out empties the wallet.
 */
test("the ticket wallet in the app, offline and giving a ticket away", async ({ browser }) => {
  test.setTimeout(900_000);
  const event = await seedPublishedEvent("Wallet App Night", [
    { name: "General", pricing: "FREE", quantity: 50 },
  ]);
  const listed = await ticketsOf(event);
  const hana = await person("Hana");
  const kebede = await person("Kebede");
  const placed = await api(
    "POST",
    "/v1/me/event-orders",
    {
      organizerSlug: event.salon.orgSlug,
      eventSlug: event.slug,
      occurrenceId: listed.occurrenceId,
      items: [{ ticketTypeId: event.types.General!, quantity: 2 }],
    },
    hana.access,
  );
  const mine = await api("GET", `/v1/me/tickets?orderId=${placed.id}`, undefined, hana.access);
  const first = mine.items[0] as { id: string; serial: string };
  const second = mine.items[1] as { id: string; serial: string };
  const firstDetail = await api("GET", `/v1/me/tickets/${first.id}`, undefined, hana.access);

  const context = await browser.newContext({
    locale: "en-US",
    timezoneId: "Africa/Addis_Ababa",
    viewport: { width: 390, height: 844 },
  });
  const page = await openAs(context, hana);

  // Bookings lists both tickets, saved on the phone.
  await page.goto(`${MOBILE}/bookings`);
  await expect(page.getByText(event.title, { exact: true }).first()).toBeVisible();
  await expect(page.getByText(new RegExp(`${first.serial} · Valid`))).toBeVisible();
  await expect(page.getByText(new RegExp(`${second.serial} · Valid`))).toBeVisible();
  expect(await savedKeys(page)).toHaveLength(3); // the index and two tickets

  // The pass: the QR code, the serial, where the event is. The code decodes back to the secret the API holds.
  await page.getByText(new RegExp(`${first.serial} · Valid`)).click();
  const qr = page.getByRole("img", { name: `Ticket QR code for ${event.title}` });
  await expect(qr).toBeVisible();
  await expect(page.getByText(first.serial, { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Saved on this phone. It works without internet.")).toBeVisible();
  const decoded = await readQr(page);
  if (decoded !== null) expect(decoded).toBe(firstDetail.qrSecret);
  else
    console.warn(
      "Nothing here can read a QR code (set QR_DECODER, see qr-decode.swift): not decoded.",
    );

  // Give it to Kebede from the pass: the waiting offer replaces the button.
  await page.getByRole("button", { name: "Give to someone else" }).click();
  await page.getByLabel("Their phone number").fill(`0${kebede.phone.slice(4)}`);
  await page.getByRole("button", { name: "Send the ticket" }).click();
  await expect(page.getByText(/Waiting for .* to accept/)).toBeVisible();
  await expect(qr).toBeVisible(); // until they accept the ticket is still Hana's

  // The connection drops. Kebede accepts meanwhile. Hana's phone still shows the pass it has, and says it is offline.
  await context.setOffline(true);
  const offers = await api("GET", "/v1/me/ticket-transfers", undefined, kebede.access);
  expect(offers.items).toHaveLength(1);
  await api("POST", `/v1/me/ticket-transfers/${offers.items[0].id}/accept`, {}, kebede.access);
  await page.goBack();
  await expect(page.getByText(/We couldn't refresh your tickets/)).toBeVisible();
  await page
    .getByText(new RegExp(`${first.serial}`))
    .first()
    .click();
  await expect(qr).toBeVisible();
  await expect(page.getByText("You're offline. The code on this page still works.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancel the transfer" })).toBeVisible();

  // Back online the next refresh corrects it: given away, no code, and the old secret is erased from the phone.
  await context.setOffline(false);
  await page.goBack();
  await page
    .getByText(new RegExp(`${first.serial}`))
    .first()
    .click();
  await expect(page.getByText("Given to Kebede")).toBeVisible();
  await expect(qr).toHaveCount(0);
  expect(await savedText(page)).not.toContain(firstDetail.qrSecret);

  // An offer to Kebede for the second ticket appears in his Bookings and is accepted there.
  await api(
    "POST",
    `/v1/me/tickets/${second.id}/transfers`,
    { phone: kebede.phone, language: "en" },
    hana.access,
  );
  const kContext = await browser.newContext({
    locale: "en-US",
    timezoneId: "Africa/Addis_Ababa",
    viewport: { width: 390, height: 844 },
  });
  const kPage = await openAs(kContext, kebede);
  await kPage.goto(`${MOBILE}/bookings`);
  await expect(kPage.getByText("Tickets sent to you")).toBeVisible();
  await expect(kPage.getByText("Hana sent you a ticket")).toBeVisible();
  await kPage.getByText("Hana sent you a ticket").click();
  await expect(kPage.getByRole("heading", { name: "Hana sent you a ticket" })).toBeVisible();
  await kPage.getByRole("button", { name: "Accept the ticket" }).click();
  await expect(kPage.getByRole("img", { name: `Ticket QR code for ${event.title}` })).toBeVisible();
  const secondNow = await api("GET", `/v1/me/tickets/${second.id}`, undefined, kebede.access);
  const read = await readQr(kPage);
  if (read !== null) expect(read).toBe(secondNow.qrSecret);

  // Signing out empties the wallet on the phone.
  expect((await savedKeys(kPage)).length).toBeGreaterThan(1);
  await kPage.goto(`${MOBILE}/account`);
  await kPage.getByRole("button", { name: "Sign out" }).click();
  await expect(kPage.getByRole("button", { name: "Sign in", exact: true }).first()).toBeVisible();
  await expect.poll(() => savedKeys(kPage)).toHaveLength(0);

  await context.close();
  await kContext.close();
});
