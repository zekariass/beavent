import { expect, test, type Page } from "@playwright/test";
import { api } from "./seed.ts";
import { scanResults, seedDoorEvent, voidTicket, type DoorEvent } from "./door-support.ts";

const BUSINESS_APP = process.env.BUSINESS_MOBILE_URL ?? "http://localhost:19007";
const visible = (locator: ReturnType<Page["getByText"]>) => locator.filter({ visible: true });

/** Types a serial in "Find a ticket" and checks it in; the result panel is what the staff member sees. */
async function checkInBySerial(page: Page, serial: string) {
  await page.getByRole("button", { name: "Find a ticket" }).filter({ visible: true }).click();
  await page.getByLabel("Name, phone or serial").fill(serial);
  await page
    .getByRole("link", { name: /Serial/ })
    .or(page.getByRole("button", { name: /Serial/ }))
    .first()
    .click();
}

async function dismissResult(page: Page) {
  const next = page.getByRole("button", { name: "Scan next ticket" });
  if (await next.isVisible().catch(() => false)) await next.click();
}

async function pairPhone(page: Page, door: DoorEvent, deviceName: string) {
  const code = await door.pairingCode(deviceName);
  await page.goto(`${BUSINESS_APP}/checkin`);
  await page.getByLabel("Pairing code").fill(code);
  await page.getByRole("button", { name: "Pair this phone" }).click();
  await expect(visible(page.getByText(door.event.title)).first()).toBeVisible({ timeout: 60_000 });
}

/**
 * Plan 7.3, the door scanner in the business app (web build). The camera itself cannot be driven in a browser, so the
 * tickets are checked in by serial through "Find a ticket", which takes the same path as a scan (the engine's `scan`):
 * pairing with a code, the signed manifest verified against the real server's signature, online results from the
 * server, offline decisions from the manifest, the queue and its sync, conflicts and a revoked device.
 */
test("a phone pairs, checks tickets in online, keeps working offline and syncs", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const door = await seedDoorEvent("Door night", ["Selam Bekele", "Dawit Haile", "Meron Tesfaye"]);
  const [first, second, third] = door.tickets as [
    (typeof door.tickets)[0],
    (typeof door.tickets)[0],
    (typeof door.tickets)[0],
  ];
  voidTicket(third.id);

  const context = await browser.newContext({
    locale: "en-US",
    viewport: { width: 390, height: 844 },
  });
  const page = await context.newPage();
  await pairPhone(page, door, "Gate 1");
  // The manifest downloaded and its signature held: the screen says it is ready offline with all three tickets.
  await expect(visible(page.getByText(/Ready offline · 3 tickets/)).first()).toBeVisible();
  await expect(visible(page.getByText("Online · everything is sent")).first()).toBeVisible();

  // Online: the server decides. First entry, then the same ticket again.
  await checkInBySerial(page, first.serial);
  await expect(visible(page.getByText("Admitted", { exact: true })).first()).toBeVisible();
  await expect(visible(page.getByText("Selam Bekele")).first()).toBeVisible();
  await page.waitForTimeout(2000); // an admitted ticket clears itself
  await page.getByLabel("Name, phone or serial").fill(first.serial);
  await page
    .getByRole("button", { name: /Serial/ })
    .or(page.getByRole("link", { name: /Serial/ }))
    .first()
    .click();
  await expect(visible(page.getByText("Already inside")).first()).toBeVisible();
  await dismissResult(page);

  // A taken-back ticket is refused, as the server judged it (the manifest already knew it too).
  await page.getByLabel("Name, phone or serial").fill(third.serial);
  await page
    .getByRole("button", { name: /Serial/ })
    .or(page.getByRole("link", { name: /Serial/ }))
    .first()
    .click();
  await expect(visible(page.getByText("Ticket no longer valid")).first()).toBeVisible();
  await dismissResult(page);

  // Offline: the phone decides from the signed manifest and queues the scan.
  await context.setOffline(true);
  await page.getByLabel("Name, phone or serial").fill(second.serial);
  await page
    .getByRole("button", { name: /Serial/ })
    .or(page.getByRole("link", { name: /Serial/ }))
    .first()
    .click();
  await expect(visible(page.getByText("Admitted (offline)", { exact: true })).first()).toBeVisible({
    timeout: 30_000,
  });
  await expect(visible(page.getByText(/Checked against the saved list/)).first()).toBeVisible();
  await expect(visible(page.getByText(/Offline · 1 scan to send/)).first()).toBeVisible();
  expect(scanResults(second.id)).toEqual([]); // the server has not heard of it yet
  await page.waitForTimeout(2000);

  // Back online: the queue is sent by itself and the server records the same scan.
  await context.setOffline(false);
  await expect(async () => {
    expect(scanResults(second.id)).toEqual(["ADMITTED"]);
  }).toPass({ timeout: 60_000 });
  await context.close();
});

test("a revoked phone goes back to pairing and keeps what it had not sent", async ({ browser }) => {
  test.setTimeout(180_000);
  const door = await seedDoorEvent("Door revoke", ["Hana Girma"]);
  const ticket = door.tickets[0]!;
  const context = await browser.newContext({
    locale: "en-US",
    viewport: { width: 390, height: 844 },
  });
  const page = await context.newPage();
  await pairPhone(page, door, "Gate 2");
  await expect(visible(page.getByText(/Ready offline · 1 ticket/)).first()).toBeVisible();

  // Offline, a scan is queued; meanwhile the organizer removes the device. (Open the screen first: the dev server
  // loads each route's code when it is first visited.)
  await page.getByRole("button", { name: "Find a ticket" }).filter({ visible: true }).click();
  await expect(page.getByLabel("Name, phone or serial")).toBeVisible();
  await context.setOffline(true);
  await page.getByLabel("Name, phone or serial").fill(ticket.serial);
  await page
    .getByRole("link", { name: /Serial/ })
    .or(page.getByRole("button", { name: /Serial/ }))
    .first()
    .click();
  await expect(visible(page.getByText("Admitted (offline)", { exact: true })).first()).toBeVisible({
    timeout: 30_000,
  });
  const devices = await api(
    "GET",
    `/v1/orgs/${door.orgId}/events/${door.eventId}/devices`,
    undefined,
    door.token,
  );
  for (const d of devices.items as { id: string }[])
    await api(
      "POST",
      `/v1/orgs/${door.orgId}/events/${door.eventId}/devices/${d.id}/revoke`,
      {},
      door.token,
    );
  await context.setOffline(false);

  await page.goBack();
  await expect(visible(page.getByText(/removed from the door/)).first()).toBeVisible({
    timeout: 60_000,
  });
  await expect(
    visible(page.getByText(/1 scan from before is still waiting/)).first(),
  ).toBeVisible();
  await context.close();
});
