import { expect, test } from "@playwright/test";
import { api } from "./seed.ts";
import {
  acceptAndPay,
  addisDay,
  askForQuotes,
  buffet,
  call,
  eventually,
  leadOf,
  newCustomer,
  payDeposit,
  query,
  seedVendor,
  sendQuote,
  sql,
  stepUpToken,
} from "./vendors-support.ts";

/**
 * Event vendors (docs/11), end to end against a running stack: a vendor is set up through the API, a customer asks two
 * vendors for quotes, one quote is accepted and its deposit paid on the ArifPay stub, the rest is settled and the
 * booking is completed. The money rules are checked on the amounts the API answers and on the fee assessed in the
 * database. Needs the API started with `BEAVENT_VENDORS_WORKER_INTERVAL_MS=2000` (the sweeps of holds and finished days
 * then run every 2 s), the ArifPay stub (`ARIFPAY_STUB_URL`) and `POSTGRES_DB`/`POSTGRES_CONTAINER` of the stack.
 *
 * Amounts (Ethiopia, docs/11 §3): Br 650 a guest for 150 guests is Br 97,500; a 30 % deposit is Br 29,250 and the rest
 * Br 68,250; Beavent's 5 % plus 15 % VAT on it is Br 5,606.25 (seller-paid, so the customer's price is all in).
 */
test.describe.configure({ mode: "serial" });
test.setTimeout(240_000);

const TOTAL = 9_750_000;
const DEPOSIT = 2_925_000;
const BALANCE = 6_825_000;
const FEE = 560_625;

const minor = (money: { amountMinor: number }) => money.amountMinor;

/** The fee assessed on the order of a booking, VAT included, from the database. */
const assessedFee = (bookingId: string) =>
  Number(
    query(
      `select coalesce(sum(a.amount_minor + a.vat_minor), 0) from billing.fee_assessments a ` +
        `join vendors.bookings b on b.order_id = a.order_id where b.id = '${bookingId}' ` +
        `and a.fee_code = 'VENDOR_COMMISSION' and a.status not in ('REVERSED','WAIVED')`,
    )[0],
  );

test("a customer asks two vendors, accepts one, pays the deposit and the booking is done after the day", async () => {
  const winner = await seedVendor("Selam Catering");
  const other = await seedVendor("Tsion Catering");
  const customer = await newCustomer("Liya");
  const on = addisDay(30);
  let requestId = "";
  let winnerLead = "";
  let quoteId = "";
  let bookingId = "";

  await test.step("1. the customer finds the vendors and asks both for a quote", async () => {
    // The directory is paged and a shared stack holds many caterers: follow the cursor.
    const ids: string[] = [];
    for (let cursor = ""; ;) {
      const found = await api(
        "GET",
        `/v1/public/vendors?category=CATERING&guests=150&date=${on}&limit=100${cursor}`,
        undefined,
      );
      ids.push(...found.items.map((v: { id: string }) => v.id));
      if (!found.page.nextCursor) break;
      cursor = `&cursor=${encodeURIComponent(found.page.nextCursor)}`;
    }
    expect(ids).toContain(winner.orgId);
    expect(ids).toContain(other.orgId);
    const page = await api("GET", `/v1/public/vendors/${winner.orgId}?date=${on}`);
    expect(page.available).toBe(true);
    expect(page.packages[0].name.en).toBe("Classic buffet");
    expect(minor(page.fromPrice)).toBe(65_000);

    requestId = await askForQuotes(customer, on, [winner, other]);
    const mine = await api("GET", `/v1/me/quote-requests/${requestId}`, undefined, customer.token);
    expect(mine.status).toBe("OPEN");
    expect(mine.vendors.map((v: { status: string }) => v.status)).toEqual(["NEW", "NEW"]);
  });

  await test.step("2. the vendor sees the lead, previews the quote and sends it; the fee shown is the fee charged", async () => {
    const inbox = await api(
      "GET",
      `/v1/orgs/${winner.orgId}/quote-requests?state=NEW`,
      undefined,
      winner.token,
    );
    expect(inbox.counts.new).toBeGreaterThanOrEqual(1);
    winnerLead = await leadOf(winner, requestId);
    const lead = await api(
      "GET",
      `/v1/orgs/${winner.orgId}/quote-requests/${winnerLead}`,
      undefined,
      winner.token,
    );
    expect(lead.guests).toBe(150);
    expect(lead.otherVendors).toBe(1);
    expect(lead.customerName).toBe("Liya");

    const preview = await api(
      "POST",
      `/v1/orgs/${winner.orgId}/quote-requests/${winnerLead}/quote-preview`,
      buffet(),
      winner.token,
    );
    expect(minor(preview.total)).toBe(TOTAL);
    expect(minor(preview.deposit)).toBe(DEPOSIT);
    expect(minor(preview.balance)).toBe(BALANCE);
    expect(minor(preview.fee)).toBe(FEE);
    expect(minor(preview.youGet)).toBe(TOTAL - FEE);
    expect(preview.freeCancelOn).toBe(addisDay(30 - 14));
    expect(preview.balanceDueOn).toBe(addisDay(29));

    // A deposit below the market's smallest is refused.
    const low = await call(
      "POST",
      `/v1/orgs/${winner.orgId}/quote-requests/${winnerLead}/quote`,
      buffet({ depositPercent: 5 }),
      winner.token,
    );
    expect(low.status).toBe(400);

    const sent = await api(
      "POST",
      `/v1/orgs/${winner.orgId}/quote-requests/${winnerLead}/quote`,
      buffet(),
      winner.token,
    );
    quoteId = sent.id;
    expect(minor(sent.fee)).toBe(minor(preview.fee));
    expect(minor(sent.youGet)).toBe(minor(preview.youGet));
    // The other vendor quotes too, with a different price.
    await sendQuote(other, requestId, { unitPriceMinor: 60_000 });

    const mine = await api("GET", `/v1/me/quote-requests/${requestId}`, undefined, customer.token);
    const mineWinner = mine.vendors.find((v: { vendorId: string }) => v.vendorId === winner.orgId);
    expect(mineWinner.status).toBe("QUOTED");
    expect(minor(mineWinner.quote.total)).toBe(TOTAL);
    // What the vendor gets is for the vendor only.
    expect(mineWinner.quote.fee).toBeUndefined();
    expect(mineWinner.quote.youGet).toBeUndefined();
  });

  await test.step("3. the customer accepts, the deposit is paid on the stub and the booking is confirmed", async () => {
    const accepted = await api(
      "POST",
      `/v1/me/quotes/${quoteId}/accept`,
      { language: "en" },
      customer.token,
    );
    bookingId = accepted.bookingId;
    expect(minor({ amountMinor: accepted.payment.amountMinor })).toBe(DEPOSIT);
    // Accepting again resumes the same payment.
    const again = await api(
      "POST",
      `/v1/me/quotes/${quoteId}/accept`,
      { language: "en" },
      customer.token,
    );
    expect(again.bookingId).toBe(bookingId);
    expect(again.payment.attemptId).toBe(accepted.payment.attemptId);
    const held = await api("GET", `/v1/me/quote-requests/${requestId}`, undefined, customer.token);
    expect(held.status).toBe("ACCEPTING");
    expect(held.booking.status).toBe("HELD");

    const booking = await payDeposit(customer, accepted);
    expect(booking.status).toBe("CONFIRMED");
    expect(booking.paymentState).toBe("PAID");
    expect(minor(booking.paid)).toBe(DEPOSIT);
    expect(minor(booking.balance)).toBe(BALANCE);
    expect(booking.freeCancelOn).toBe(addisDay(16));

    // The fee assessed in the database is the one the preview showed.
    expect(assessedFee(bookingId)).toBe(FEE);
  });

  await test.step("4. the other vendor's lead is lost and its quote closed", async () => {
    const mine = await api("GET", `/v1/me/quote-requests/${requestId}`, undefined, customer.token);
    expect(mine.status).toBe("BOOKED");
    const lost = await api(
      "GET",
      `/v1/orgs/${other.orgId}/quote-requests?state=LOST`,
      undefined,
      other.token,
    );
    const row = lost.items.find((l: { requestId: string }) => l.requestId === requestId);
    expect(row.status).toBe("LOST");
    expect(row.lostReason).toBe("CHOSE_OTHER");
    const won = await api(
      "GET",
      `/v1/orgs/${winner.orgId}/quote-requests?state=WON`,
      undefined,
      winner.token,
    );
    expect(won.items.some((l: { requestId: string }) => l.requestId === requestId)).toBe(true);
    // The booking is in the winner's list with the customer's number.
    const bookings = await api(
      "GET",
      `/v1/orgs/${winner.orgId}/vendor-bookings`,
      undefined,
      winner.token,
    );
    const mineB = bookings.items.find((b: { id: string }) => b.id === bookingId);
    expect(mineB.status).toBe("CONFIRMED");
    expect(mineB.customerPhone).toBe(customer.phone);
    // The other vendor's quote can no longer be accepted.
    const otherQuote = mine.vendors.find((v: { vendorId: string }) => v.vendorId === other.orgId);
    const refused = await call(
      "POST",
      `/v1/me/quotes/${otherQuote.quote.id}/accept`,
      { language: "en" },
      customer.token,
    );
    expect(refused.status).toBe(409);
  });

  await test.step("5. the vendor records the rest as paid directly", async () => {
    const link = await api(
      "POST",
      `/v1/me/vendor-bookings/${bookingId}/balance-link`,
      undefined,
      customer.token,
    );
    expect(minor(link.amount)).toBe(BALANCE);
    const recorded = await api(
      "POST",
      `/v1/orgs/${winner.orgId}/vendor-bookings/${bookingId}/balance-received`,
      undefined,
      winner.token,
    );
    expect(recorded.balanceSettled).toBe("DIRECT");
    const twice = await call(
      "POST",
      `/v1/orgs/${winner.orgId}/vendor-bookings/${bookingId}/balance-received`,
      undefined,
      winner.token,
    );
    expect(twice.status).toBe(409);
    // No payment link once the rest is settled.
    const late = await call(
      "POST",
      `/v1/me/vendor-bookings/${bookingId}/balance-link`,
      undefined,
      customer.token,
    );
    expect(late.status).toBe(409);
  });

  await test.step("6. the day ends and the booking is completed; the customer can review", async () => {
    // Not reviewable before the event.
    const early = await call(
      "POST",
      `/v1/me/vendor-bookings/${bookingId}/review`,
      { rating: 5 },
      customer.token,
    );
    expect(early.status).toBe(409);
    // The test stack cannot move its clock, so the event day moves into the past (the vendor worker runs every 2 s).
    sql(`update vendors.bookings set event_on = '${addisDay(-2)}' where id = '${bookingId}'`);
    const done = await eventually("the booking to be completed", async () => {
      const b = await api("GET", `/v1/me/vendor-bookings/${bookingId}`, undefined, customer.token);
      return b.status === "COMPLETED" ? b : false;
    });
    // The rest was recorded as paid directly, so it stays DIRECT.
    expect(done.balanceSettled).toBe("DIRECT");
    expect(done.reviewable).toBe(true);
    const review = await call(
      "POST",
      `/v1/me/vendor-bookings/${bookingId}/review`,
      { rating: 5, body: "Wonderful food" },
      customer.token,
    );
    expect(review.status).toBe(201);
    const page = await api("GET", `/v1/public/vendors/${winner.orgId}`);
    expect(page.reviewCount).toBe(1);
  });
});

test("a booking completed with an unrecorded rest presumes it settled with the vendor", async () => {
  const vendor = await seedVendor("Presumed Catering");
  const customer = await newCustomer("Hana");
  const requestId = await askForQuotes(customer, addisDay(20), [vendor]);
  const { booking } = await acceptAndPay(customer, await sendQuote(vendor, requestId));
  sql(`update vendors.bookings set event_on = '${addisDay(-1)}' where id = '${booking.id}'`);
  const done = await eventually("the booking to be completed", async () => {
    const b = await api("GET", `/v1/me/vendor-bookings/${booking.id}`, undefined, customer.token);
    return b.status === "COMPLETED" ? b : false;
  });
  expect(done.balanceSettled).toBe("PRESUMED");
  // Beavent's fee on the rest (70 % of it) is owed by the vendor, and the order is completed.
  expect(
    query(
      `select o.status from commerce.orders o join vendors.bookings b on b.order_id = o.id where b.id = '${booking.id}'`,
    )[0],
  ).toBe("COMPLETED");
});

test("cancelling on or before the free-cancellation day gives the deposit back", async () => {
  const vendor = await seedVendor("Early Catering");
  const customer = await newCustomer("Meron");
  await test.step("well before it", async () => {
    const requestId = await askForQuotes(customer, addisDay(30), [vendor]);
    const { booking } = await acceptAndPay(customer, await sendQuote(vendor, requestId));
    const cancelled = await api(
      "POST",
      `/v1/me/vendor-bookings/${booking.id}/cancel`,
      { reason: "We moved the date" },
      customer.token,
    );
    expect(cancelled.status).toBe("CANCELLED");
    expect(cancelled.cancelledBy).toBe("CUSTOMER");
    expect(minor(cancelled.refund.amount)).toBe(DEPOSIT);
    // Cancelling twice changes nothing and refunds once.
    const twice = await call(
      "POST",
      `/v1/me/vendor-bookings/${booking.id}/cancel`,
      {},
      customer.token,
    );
    expect(twice.status).toBe(200);
    expect(
      query(
        `select count(*) from payments.refunds r join vendors.bookings b on b.order_id = r.order_id where b.id = '${booking.id}'`,
      )[0],
    ).toBe("1");
    // The request ended (the other vendors already lost it) and the day is free again.
    const mine = await api("GET", `/v1/me/quote-requests/${requestId}`, undefined, customer.token);
    expect(mine.status).toBe("WITHDRAWN");
  });
  await test.step("on the last free day itself (14 days before the event)", async () => {
    const requestId = await askForQuotes(customer, addisDay(14), [vendor]);
    const { booking } = await acceptAndPay(customer, await sendQuote(vendor, requestId));
    expect(booking.freeCancelOn).toBe(addisDay(0));
    const cancelled = await api(
      "POST",
      `/v1/me/vendor-bookings/${booking.id}/cancel`,
      {},
      customer.token,
    );
    expect(minor(cancelled.refund.amount)).toBe(DEPOSIT);
  });
});

test("cancelling after the free-cancellation day leaves the deposit with the vendor", async () => {
  const vendor = await seedVendor("Late Catering");
  const customer = await newCustomer("Selam");
  // The event is in 5 days: free cancellation ended 9 days ago.
  const requestId = await askForQuotes(customer, addisDay(5), [vendor]);
  const { booking } = await acceptAndPay(customer, await sendQuote(vendor, requestId));
  expect(booking.freeCancelOn).toBe(addisDay(-9));
  const cancelled = await api(
    "POST",
    `/v1/me/vendor-bookings/${booking.id}/cancel`,
    {},
    customer.token,
  );
  expect(cancelled.status).toBe("CANCELLED");
  expect(minor(cancelled.refund.amount)).toBe(0);
  expect(
    query(
      `select coalesce(sum(r.amount_minor), 0) from payments.refunds r join vendors.bookings b on b.order_id = r.order_id where b.id = '${booking.id}'`,
    )[0],
  ).toBe("0");
  // The day is free again for the next customer.
  const next = await newCustomer("Abel");
  const again = await askForQuotes(next, addisDay(5), [vendor]);
  const quote = await sendQuote(vendor, again);
  const accepted = await api("POST", `/v1/me/quotes/${quote}/accept`, {}, next.token);
  expect(accepted.bookingId).toBeTruthy();
});

test("the vendor cancels a confirmed booking with a fresh code and everything goes back", async () => {
  const vendor = await seedVendor("Sorry Catering");
  const customer = await newCustomer("Dawit");
  const requestId = await askForQuotes(customer, addisDay(20), [vendor]);
  const { booking } = await acceptAndPay(customer, await sendQuote(vendor, requestId));
  const path = `/v1/orgs/${vendor.orgId}/vendor-bookings/${booking.id}/cancel`;
  // Br 29,250 is above the refund threshold: a fresh one-time code is needed.
  const without = await call("POST", path, {}, vendor.token);
  expect(without.status).toBe(403);
  expect(JSON.stringify(without.body)).toContain("STEP_UP_REQUIRED");
  const cancelled = await api(
    "POST",
    path,
    { reason: "Our kitchen flooded" },
    await stepUpToken(vendor.phone, vendor.token),
  );
  expect(cancelled.status).toBe("CANCELLED");
  expect(cancelled.cancelledBy).toBe("VENDOR");
  const mine = await api("GET", `/v1/me/vendor-bookings/${booking.id}`, undefined, customer.token);
  expect(mine.status).toBe("CANCELLED");
  expect(minor(mine.refund.amount)).toBe(DEPOSIT);
  expect(mine.cancelReason).toBe("Our kitchen flooded");
});

test("two quotes accepted at once: one wins, the other is refused with 409", async () => {
  const a = await seedVendor("Bethel Catering", { eventsPerDay: 3 });
  const b = await seedVendor("Nahom Catering", { eventsPerDay: 3 });
  const customer = await newCustomer("Yonas");
  const requestId = await askForQuotes(customer, addisDay(35), [a, b]);
  const quoteA = await sendQuote(a, requestId);
  const quoteB = await sendQuote(b, requestId);
  const accept = (quote: string) =>
    call("POST", `/v1/me/quotes/${quote}/accept`, { language: "en" }, customer.token);
  const results = await Promise.all([accept(quoteA), accept(quoteB)]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  const winner = results.find((r) => r.status === 200)!.body;
  expect(
    query(
      `select count(*) from vendors.bookings where request_id = '${requestId}' and status = 'HELD'`,
    )[0],
  ).toBe("1");
  const booking = await payDeposit(customer, winner);
  expect(booking.status).toBe("CONFIRMED");
  expect(
    (await api("GET", `/v1/me/quote-requests/${requestId}`, undefined, customer.token)).status,
  ).toBe("BOOKED");
});

test("a vendor's last free day goes to one of two customers", async () => {
  const vendor = await seedVendor("Last Day Catering", { eventsPerDay: 1 });
  const first = await newCustomer("Kidist");
  const second = await newCustomer("Biruk");
  const on = addisDay(45);
  const quoteOne = await sendQuote(vendor, await askForQuotes(first, on, [vendor]));
  const quoteTwo = await sendQuote(vendor, await askForQuotes(second, on, [vendor]));
  const results = await Promise.all([
    call("POST", `/v1/me/quotes/${quoteOne}/accept`, {}, first.token),
    call("POST", `/v1/me/quotes/${quoteTwo}/accept`, {}, second.token),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(JSON.stringify(results.find((r) => r.status === 409)!.body)).toContain("fully booked");
});

test("an unpaid hold runs out, the request opens again and accepting resumes with a new payment", async () => {
  const vendor = await seedVendor("Patient Catering");
  const customer = await newCustomer("Rahel");
  const requestId = await askForQuotes(customer, addisDay(30), [vendor]);
  const quote = await sendQuote(vendor, requestId);
  const accepted = await api(
    "POST",
    `/v1/me/quotes/${quote}/accept`,
    { language: "en" },
    customer.token,
  );
  // Nobody pays; the hold's time is up (the worker releases it within seconds).
  sql(
    `update vendors.bookings set hold_expires_at = now() - interval '1 minute' where id = '${accepted.bookingId}'`,
  );
  await eventually("the hold to be released", async () => {
    const r = await api("GET", `/v1/me/quote-requests/${requestId}`, undefined, customer.token);
    return r.status === "OPEN" ? r : false;
  });
  expect(query(`select status from vendors.bookings where id = '${accepted.bookingId}'`)[0]).toBe(
    "EXPIRED",
  );
  expect(
    query(
      `select o.status from commerce.orders o join vendors.bookings b on b.order_id = o.id where b.id = '${accepted.bookingId}'`,
    )[0],
  ).toBe("EXPIRED");
  // The quote is still valid: accepting again opens a new booking, which can be paid.
  const { booking } = await acceptAndPay(customer, quote);
  expect(booking.status).toBe("CONFIRMED");
  expect(booking.id).not.toBe(accepted.bookingId);
});
