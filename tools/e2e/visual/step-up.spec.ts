import { expect as baseExpect, test, type Page } from "@playwright/test";
import { seedPublishedEvent } from "../tests/events-support.ts";
import { namedBuyer, payOrder, placeOrder } from "../tests/ops-support.ts";
import { codeCount, codeFor, sendCode } from "../tests/support.ts";

const expect = baseExpect.configure({ timeout: 60_000 });
test.use({ actionTimeout: 30_000 });
const WEB = process.env.WEB_URL ?? "http://localhost:3000";
const PHONE = { width: 360, height: 740 };
const DESKTOP = { width: 1280, height: 800 };
const LOOKS = [
  { scheme: "light", language: "en", viewport: "desktop", size: DESKTOP },
  { scheme: "dark", language: "en", viewport: "phone", size: PHONE },
  { scheme: "light", language: "am", viewport: "phone", size: PHONE },
  { scheme: "dark", language: "am", viewport: "desktop", size: DESKTOP },
] as const;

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

/**
 * SEC-06: the business console asks for a fresh one-time code before a large refund, a cancellation, a postponement and
 * taking a ticket back. The panel sits in the form, is sent as soon as it shows, says where the code went, and shows a
 * wrong code. Both languages and themes, phone and desktop. Needs the API started with a short resend window and room for
 * several codes per phone (BEAVENT_AUTH_OTP_RESEND_AFTER=1s, BEAVENT_AUTH_OTP_PER_PHONE_PER_HOUR=200).
 */
test("step-up codes · large refund, cancel, postpone and take back, both languages and themes", async ({
  browser,
}) => {
  test.setTimeout(1_800_000);
  const types = [{ name: "Gold", priceMinor: 700_000, quantity: 60 }];
  const main = await seedPublishedEvent("Gala Night", types);
  const doomed = await seedPublishedEvent("Lost Night", types);
  const orders: string[] = [];
  for (const [first, event] of [
    ["Hana", main],
    ["Meron", main],
    ["Abebe", main],
    ["Selam", main],
    ["Tigist", main],
    ["Lulit", doomed],
  ] as const) {
    const buyer = await namedBuyer(first);
    const order = await placeOrder(event, buyer.token, [{ name: "Gold", quantity: 1 }]);
    await payOrder(order.id, buyer.token);
    orders.push(order.id);
  }
  const phone = main.salon.phone;
  const org = main.salon.orgId;

  const page = await (
    await browser.newContext({ locale: "en-US", timezoneId: "Africa/Addis_Ababa" })
  ).newPage();
  page.on("dialog", (dialog) => void dialog.accept());
  await signIn(page, phone);
  const code = page.locator("input[name=code]");
  const sent = page.getByText(/We sent a code to|ኮድ ወደ/);

  // A large refund: the primary button sends the code, then asks again with it. A wrong code stays in the form.
  for (const [i, look] of LOOKS.entries()) {
    await page.emulateMedia({ colorScheme: look.scheme });
    await page.setViewportSize(look.size);
    await page.goto(`${WEB}/${look.language}/business/o/${org}/refund/${orders[i]}`);
    await page.getByRole("button", { name: /^\+ / }).first().click();
    await page.locator("input[maxlength='300']").fill("Cannot come");
    await shot(page, `stepup-refund-ready-${look.language}-${look.scheme}-${look.viewport}`);
    await page.locator("button.bg-brand-gradient").last().click();
    await expect(sent).toBeVisible();
    await shot(page, `stepup-refund-code-${look.language}-${look.scheme}-${look.viewport}`);
    await code.fill("000000");
    await page.locator("button.bg-brand-gradient").last().click();
    await expect(page.getByRole("alert").filter({ hasText: /\S/ }).first()).toBeVisible();
    await shot(page, `stepup-refund-wrong-${look.language}-${look.scheme}-${look.viewport}`);
  }

  // The same refund with the right code goes through (the resend button sends a new one first).
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize(DESKTOP);
  await page.goto(`${WEB}/en/business/o/${org}/refund/${orders[4]}`);
  await page.getByRole("button", { name: /^\+ / }).first().click();
  await page.locator("input[maxlength='300']").fill("Cannot come");
  let seen = codeCount(phone);
  await page.locator("button.bg-brand-gradient").last().click();
  await expect(sent).toBeVisible();
  await code.fill(await codeFor(phone, seen));
  await page.locator("button.bg-brand-gradient").last().click();
  await expect(page.getByText(/Given back Br/)).toBeVisible();
  await shot(page, "stepup-refund-done-en-light-desktop");

  // The event's Manage tab: postpone, and cancel (two steps, the code asked in the second).
  const manage = (event: typeof main, language: string) =>
    `${WEB}/${language}/business/o/${event.salon.orgId}/events/${event.eventId}?step=manage`;
  for (const look of LOOKS) {
    await page.emulateMedia({ colorScheme: look.scheme });
    await page.setViewportSize(look.size);
    await page.goto(manage(main, look.language));
    await page.locator("input[name=startDate]").fill("2027-03-01");
    await page.locator("input[name=startTime]").fill("18:00");
    await page.locator("input[name=endTime]").fill("21:00");
    await page.locator("form:has(input[name=startDate]) button:not([type=button])").last().click();
    await expect(sent).toBeVisible();
    await shot(page, `stepup-postpone-${look.language}-${look.scheme}-${look.viewport}`);
  }
  for (const look of LOOKS) {
    await page.emulateMedia({ colorScheme: look.scheme });
    await page.setViewportSize(look.size);
    await page.goto(manage(main, look.language));
    await page.getByRole("button", { name: /Cancel…|ሰርዝ…/ }).click();
    await page.getByRole("button", { name: /Yes, cancel and refund|አዎ፣ ሰርዝና መልስ/ }).click();
    await expect(sent).toBeVisible();
    await shot(page, `stepup-cancel-${look.language}-${look.scheme}-${look.viewport}`);
  }

  // Cancelling for real: one code covers the cancellation and the refunds it starts.
  // The organizer of this event is another account: sign in as them first.
  const other = await (
    await browser.newContext({ locale: "en-US", timezoneId: "Africa/Addis_Ababa" })
  ).newPage();
  other.on("dialog", (dialog) => void dialog.accept());
  await other.setViewportSize(DESKTOP);
  await signIn(other, doomed.salon.phone);
  await other.goto(manage(doomed, "en"));
  await other.getByRole("button", { name: "Cancel…" }).click();
  seen = codeCount(doomed.salon.phone);
  const confirmCancel = other.getByRole("button", { name: "Yes, cancel and refund" });
  await confirmCancel.click();
  // This account signed in a moment ago, and a number may be sent a new code only after the resend delay: when the first
  // ask is refused the sheet counts the wait down and sends the code by itself (about 30 s). "Try sending again" stays as
  // the fallback for any other failure, which is what a person would press.
  const sentToOther = other.getByText(/We sent a code to/);
  const tryAgain = other.getByRole("button", { name: "Try sending again" });
  await expect(async () => {
    if (await tryAgain.isVisible()) await tryAgain.click();
    await expect(sentToOther).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 60_000 });
  await other.locator("input[name=code]").fill(await codeFor(doomed.salon.phone, seen));
  await confirmCancel.click();
  await expect(other.getByText("This event is cancelled.")).toBeVisible();
  await shot(other, "stepup-cancel-done-en-light-desktop");

  // Taking a ticket back, in the attendee list.
  await page.goto(`${WEB}/en/business/o/${org}/events/${main.eventId}?step=attendees`);
  await page.getByText("Take back").first().click();
  await page.getByLabel("Why (kept in the record)").first().fill("Comp ticket given twice");
  await page.getByRole("button", { name: "Take this ticket back" }).first().click();
  await expect(sent).toBeVisible();
  await shot(page, "stepup-void-en-light-desktop");
});
