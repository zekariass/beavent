import type { Page } from "@playwright/test";

/**
 * On a time step of the consumer app (booking, or moving a booking): picks a day late in the week strip that has free
 * times, then the first free time of that day. Late in the week is far enough ahead for the time to stay free
 * whatever the hour, and for the free-cancellation window to be open. `skip` leaves out that many of the last days with
 * times (a move picks another day than the booking did).
 */
export async function chooseLaterTime(page: Page, skip = 0): Promise<void> {
  const days = page.getByRole("button", { name: /^\w+day, \w{3} \d+,/ }).filter({ visible: true });
  const times = page.getByRole("button", { name: /[AP]M,/ }).filter({ visible: true });
  await days.first().waitFor();
  let left = skip;
  for (let index = (await days.count()) - 1; index >= 2; index -= 1) {
    await days.nth(index).click();
    // The strip answers with the day's times, or with a line saying there are none: wait for either.
    const answered = await times
      .first()
      .waitFor({ timeout: 5_000 })
      .then(
        () => true,
        () => false,
      );
    if (!answered) continue;
    if (left > 0) {
      left -= 1;
      continue;
    }
    await times.first().click();
    return;
  }
  throw new Error("no day late in the week has free times");
}
