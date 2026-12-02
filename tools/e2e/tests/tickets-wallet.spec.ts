import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { api } from "./seed.ts";
import { guestOrderViaApi, seedPublishedEvent, signUp, ticketsOf, WEB } from "./events-support.ts";

/** The newest message in the API log (the `log` SMS provider) to this number that contains the text, once it is there. */
async function textTo(phone: string, containing: RegExp): Promise<RegExpMatchArray> {
  const lines = (): string[] =>
    readFileSync(process.env.API_LOG ?? "", "utf8")
      .split("\n")
      .filter((l) => l.includes(`to ${phone}]`));
  for (let attempt = 0; attempt < 100; attempt += 1) {
    for (const line of lines().reverse()) {
      const found = line.match(containing);
      if (found) return found;
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`no message to ${phone} matching ${containing}`);
}

/**
 * Plan 6.5, the wallet on the web: a person finds their ticket and its QR code, gives it to someone with a link the
 * recipient opens (the code after `#`), the recipient accepts and has a ticket with a new code, the sender's page says
 * who has it; and a guest's text message opens their tickets from a link that leaves no key in the address.
 */
test("tickets · wallet, giving a ticket away, and a guest's link", async ({ browser }) => {
  test.setTimeout(240_000);
  const event = await seedPublishedEvent("Wallet Night", [
    { name: "General", pricing: "FREE", quantity: 50 },
  ]);
  const listed = await ticketsOf(event);
  const hana = await signUp();
  const placed = await api(
    "POST",
    "/v1/me/event-orders",
    {
      organizerSlug: event.salon.orgSlug,
      eventSlug: event.slug,
      occurrenceId: listed.occurrenceId,
      items: [{ ticketTypeId: event.types.General!, quantity: 2 }],
    },
    hana.token,
  );
  const mine = await api("GET", `/v1/me/tickets?orderId=${placed.id}`, undefined, hana.token);
  const ticket = mine.items[0] as { id: string; serial: string };

  const hanaContext = await browser.newContext({ timezoneId: "Africa/Addis_Ababa" });
  await hanaContext.addCookies([{ name: "bv_web_access", value: hana.token, url: WEB }]);
  const page = await hanaContext.newPage();

  // The wallet lists both tickets, and one opens with its QR code and serial.
  await page.goto(`${WEB}/en/account/tickets`);
  await expect(page.getByRole("heading", { name: event.title })).toBeVisible();
  await expect(page.getByRole("link", { name: new RegExp(ticket.serial) })).toBeVisible();
  await page.goto(`${WEB}/en/account/tickets/${ticket.id}`);
  await expect(page.getByRole("img", { name: "QR code for entry" })).toBeVisible();
  await expect(page.getByText(ticket.serial).first()).toBeVisible();
  const before = await page.getByRole("img", { name: "QR code for entry" }).innerHTML();

  // Give it to someone: the waiting offer replaces the form.
  const kebede = await signUp();
  await api("PATCH", "/v1/me", { firstName: "Kebede" }, kebede.token);
  await page.getByRole("button", { name: "Give to someone else" }).click();
  await page.getByLabel("Their phone number").fill(`0${kebede.phone.slice(4)}`);
  await page.getByRole("button", { name: "Send the ticket" }).click();
  await expect(page.getByRole("heading", { name: /Waiting for/ })).toBeVisible();

  // The recipient opens the link from the text message (the code is after #) and accepts.
  const link = await textTo(
    kebede.phone,
    /\/tickets\/transfer\/([0-9a-f-]{36})#c=([A-Za-z0-9_-]+)/,
  );
  const kebedeContext = await browser.newContext({ timezoneId: "Africa/Addis_Ababa" });
  await kebedeContext.addCookies([{ name: "bv_web_access", value: kebede.token, url: WEB }]);
  const other = await kebedeContext.newPage();
  await other.goto(`${WEB}/en/tickets/transfer/${link[1]}#c=${link[2]}`);
  await expect(other.getByRole("heading", { name: /sent you a ticket/ })).toBeVisible();
  await other.getByRole("button", { name: "Accept the ticket" }).click();
  await expect(other.getByRole("heading", { name: "The ticket is yours" })).toBeVisible();
  expect(other.url()).not.toContain("#c=");
  await other.getByRole("link", { name: "Show the ticket" }).click();
  await expect(other.getByRole("img", { name: "QR code for entry" })).toBeVisible();
  const after = await other.getByRole("img", { name: "QR code for entry" }).innerHTML();
  expect(after).not.toBe(before);

  // The sender's page: no code, and who has it.
  await page.reload();
  await expect(page.getByRole("heading", { name: "Given to Kebede" })).toBeVisible();
  await expect(page.getByRole("img", { name: "QR code for entry" })).toHaveCount(0);

  // A guest: the link in the text carries the key after # and nothing in the address afterwards.
  const guest = await guestOrderViaApi(event, [
    { ticketTypeId: event.types.General!, quantity: 1 },
  ]);
  const open = await textTo(guest.phone, /\/tickets\/open#o=([0-9a-f-]{36})&k=([A-Za-z0-9_-]+)/);
  const guestContext = await browser.newContext();
  const guestPage = await guestContext.newPage();
  await guestPage.goto(`${WEB}/en/tickets/open#o=${open[1]}&k=${open[2]}`);
  await guestPage.waitForURL(/\/tickets\/order\/[0-9a-f-]{36}\/tickets$/);
  expect(guestPage.url()).not.toContain(open[2]!);
  await guestPage
    .getByRole("link", { name: /General/ })
    .first()
    .click();
  await expect(guestPage.getByRole("img", { name: "QR code for entry" })).toBeVisible();
  // A link that does not work says so.
  await guestPage.goto(`${WEB}/en/tickets/open#o=${open[1]}&k=wrong-key-wrong-key-wrong-key`);
  await expect(guestPage.getByRole("heading", { name: "This link doesn't work" })).toBeVisible();
});
