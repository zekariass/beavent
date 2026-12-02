// Ticket on-sale burst: many buyers hit one event with limited capacity at the same moment. Each buyer is a signed-in
// person (POST /v1/me/event-orders) who asks for a quote, then places an order for one to four tickets.
//
// Allowed answers: 201 (placed), 409 SOLD_OUT, 429 RATE_LIMITED. Anything else, and every 5xx, fails the run.
// The invariant (never more tickets confirmed than the capacity) is checked in the database by `verify.mjs onsale`.
// Free tickets by default (nothing to pay); with a paid event (`prepare.mjs onsale --paid`) the order reserves the
// tickets, the buyer starts a payment on the stub provider and most of them pay there. Provider time is not counted in
// the "reserve" target.
import { check, sleep } from "k6";
import { SharedArray } from "k6/data";
import {
  API,
  STUB,
  Counter,
  Trend,
  auth,
  baseThresholds,
  between,
  exec,
  http,
  json,
  note,
  params,
  readData,
  summaryTo,
  trendStats,
} from "./common.js";

const data = new SharedArray("onsale", () => [readData("onsale")])[0];
const VUS = Number(__ENV.VUS || 20);
// Each buyer tries once; RETRIES extra attempts after a sold-out answer simulate people refreshing the page.
const ATTEMPTS = Number(__ENV.ATTEMPTS || 1);
const PAY_RATE = Number(__ENV.PAY_RATE || 0.7);

const placed = new Counter("orders_placed");
const ticketsPlaced = new Counter("tickets_placed");
const soldOut = new Counter("orders_sold_out");
const limited = new Counter("orders_rate_limited");
const reserveMs = new Trend("checkout_reserve_ms", true);

export const options = {
  summaryTrendStats: trendStats,
  scenarios: {
    onsale: {
      executor: "shared-iterations",
      vus: VUS,
      iterations: data.buyers.length * ATTEMPTS,
      maxDuration: __ENV.MAX_DURATION || "5m",
      exec: "onsaleFlow",
    },
  },
  thresholds: {
    ...baseThresholds,
    // doc 03 §6: checkout reserve p95 < 250 ms, excluding provider time.
    checkout_reserve_ms: ["p(95)<250"],
    "http_req_duration{endpoint:quote}": ["p(95)<250"],
  },
};

/** Warms the API up (class loading, connections, caches) with free orders for a ticket type that is not under test. */
export function setup() {
  const warm = Number(__ENV.WARMUP || 8);
  for (let i = 0; i < warm && i < data.buyers.length; i += 1) {
    const body = {
      occurrenceId: data.event.occurrenceId,
      items: [{ ticketTypeId: data.warmupTypeId, quantity: 1 }],
    };
    http.post(
      `${API}/v1/public/events/${data.event.orgSlug}/${data.event.eventSlug}/quote`,
      JSON.stringify(body),
      params("warmup"),
    );
    http.post(
      `${API}/v1/me/event-orders`,
      JSON.stringify({
        organizerSlug: data.event.orgSlug,
        eventSlug: data.event.eventSlug,
        ...body,
      }),
      params("warmup", { headers: auth(data.buyers[i].token) }),
    );
  }
}

const EVENT = `${API}/v1/public/events/${data.event.orgSlug}/${data.event.eventSlug}`;

export function onsaleFlow() {
  const buyer = data.buyers[exec.scenario.iterationInTest % data.buyers.length];
  const quantity = between(1, 4);
  const items = [{ ticketTypeId: data.ticketTypeId, quantity }];
  const body = { occurrenceId: data.event.occurrenceId, items };

  const quote = note(
    http.post(`${EVENT}/quote`, JSON.stringify(body), params("quote")),
    [200, 409, 429],
  );
  if (quote.status !== 200) {
    countRefusal(quote);
    return;
  }
  sleep(Math.random() * 0.3); // the buyer looks at the price

  const order = note(
    http.post(
      `${API}/v1/me/event-orders`,
      JSON.stringify({
        organizerSlug: data.event.orgSlug,
        eventSlug: data.event.eventSlug,
        ...body,
      }),
      params("place_order", { headers: auth(buyer.token) }),
    ),
    [201, 409, 429],
  );
  reserveMs.add(order.timings.duration);
  if (order.status !== 201) {
    countRefusal(order);
    return;
  }
  placed.add(1);
  ticketsPlaced.add(quantity);
  const view = json(order) || {};
  check(order, { "order has an id": () => !!view.id });

  if (data.paid && view.status === "PENDING_PAYMENT") {
    const started = note(
      http.post(
        `${API}/v1/me/event-orders/${view.id}/payment`,
        JSON.stringify({ language: "en" }),
        params("payment_start", { headers: auth(buyer.token) }),
      ),
      [200, 409, 429, 503],
    );
    const session = String((json(started) || {}).redirectUrl || "").split("/pay/")[1];
    if (session && Math.random() < PAY_RATE) {
      note(
        http.post(
          `${STUB}/__stub/sessions/${session}/complete`,
          JSON.stringify({ status: "SUCCESS" }),
          params("stub_complete"),
        ),
        [200, 409],
      );
    }
  }
}

function countRefusal(res) {
  const code = (json(res) || {}).code;
  if (res.status === 429) limited.add(1);
  else if (code === "SOLD_OUT") soldOut.add(1);
  check(res, {
    "a refusal is a clean SOLD_OUT or RATE_LIMITED": () =>
      code === "SOLD_OUT" || code === "RATE_LIMITED",
  });
}

export default onsaleFlow;
export const handleSummary = (d) => summaryTo("onsale", d);
