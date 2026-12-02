// Webhook storm against the stub provider (ArifPay, unsigned notifications). setup() places one paid order per buyer and
// starts its payment; the storm then settles the sessions on the stub (which notifies the API) and, at the same time,
// POSTs duplicated, out-of-order and forged notifications straight to /v1/hooks/arifpay. A notification is only a hint:
// the API looks the payment up with its own key, so the invariants are
//   - an order is confirmed exactly once, and only if the provider says the session succeeded,
//   - a forged "SUCCESS" for a session that failed (or is unknown) never confirms anything,
//   - the receive-to-processed lag stays bounded (doc 03 §6: confirmation within 5 s of the payment).
// `verify.mjs webhooks` then reads the ledger and the lag metric.
import { check, sleep } from "k6";
import { SharedArray } from "k6/data";
import {
  API,
  STUB,
  Counter,
  Trend,
  auth,
  baseThresholds,
  exec,
  http,
  json,
  note,
  params,
  readData,
  summaryTo,
  trendStats,
} from "./common.js";

const data = new SharedArray("webhooks", () => [readData("webhooks")])[0];
const VUS = Number(__ENV.VUS || 20);
const CONFIRM_WAIT_MS = Number(__ENV.CONFIRM_WAIT_MS || 60_000);

const confirmed = new Counter("storm_orders_confirmed");
const notConfirmed = new Counter("storm_orders_not_confirmed");
const confirmMs = new Trend("confirm_after_webhook_ms", true);
const confirmSilentMs = new Trend("confirm_without_webhook_ms", true);
const confirmMissing = new Counter("storm_confirmations_missing");

export const options = {
  summaryTrendStats: trendStats,
  setupTimeout: __ENV.SETUP_TIMEOUT || "300s",
  scenarios: {
    storm: {
      executor: "shared-iterations",
      vus: VUS,
      iterations: data.buyers.length,
      maxDuration: __ENV.MAX_DURATION || "10m",
      exec: "stormFlow",
    },
  },
  thresholds: {
    ...baseThresholds,
    // the receipt itself is stored and answered at once
    "http_req_duration{endpoint:webhook}": ["p(95)<250"],
    // doc 03 §6: payment confirmed < 5 s after the webhook
    confirm_after_webhook_ms: ["p(95)<5000"],
    storm_confirmations_missing: ["count==0"],
  },
};

/** One paid order per buyer, payment started: what is waiting for the storm. */
export function setup() {
  const waiting = [];
  const batch = 10;
  for (let from = 0; from < data.buyers.length; from += batch) {
    const slice = data.buyers.slice(from, from + batch);
    const placed = http.batch(
      slice.map((buyer, i) => [
        "POST",
        `${API}/v1/me/event-orders`,
        JSON.stringify({
          organizerSlug: data.event.orgSlug,
          eventSlug: data.event.eventSlug,
          occurrenceId: data.event.occurrenceId,
          items: [{ ticketTypeId: data.ticketTypeId, quantity: 1 }],
        }),
        params("setup_place", {
          headers: auth(buyer.token),
          ip: `10.99.${((from + i) >> 8) & 255}.${(from + i) & 255}`,
        }),
      ]),
    );
    const started = http.batch(
      placed.map((res, i) => {
        const order = json(res) || {};
        return [
          "POST",
          `${API}/v1/me/event-orders/${order.id}/payment`,
          JSON.stringify({ language: "en" }),
          params("setup_pay", {
            headers: auth(slice[i].token),
            ip: `10.99.${((from + i) >> 8) & 255}.${(from + i) & 255}`,
          }),
        ];
      }),
    );
    started.forEach((res, i) => {
      const order = json(placed[i]) || {};
      const session = String((json(res) || {}).redirectUrl || "").split("/pay/")[1];
      if (order.id && session) waiting.push({ orderId: order.id, session, token: slice[i].token });
    });
  }
  // JUNK_NOTIFICATIONS=300: that many different notifications for sessions that do not exist arrive first (an attacker, or a
  // provider replaying old events); real confirmations then queue behind them (docs/ops/load-test-report.md, F1 and F4).
  const junk = Number(__ENV.JUNK_NOTIFICATIONS || 0);
  for (let i = 0; i < junk; i += 1) {
    post(
      JSON.stringify({ sessionId: `JUNK${Date.now()}${i}`, transactionStatus: "SUCCESS" }),
      "webhook_junk",
    );
  }
  if (waiting.length < data.buyers.length * 0.9)
    throw new Error(`setup: only ${waiting.length} of ${data.buyers.length} orders were prepared`);
  return { waiting };
}

const hint = (session, status) => JSON.stringify({ sessionId: session, transactionStatus: status });

function post(body, tag, allowed = [200]) {
  return note(http.post(`${API}/v1/hooks/arifpay`, body, params(tag)), allowed);
}

function waitForOrder(item, want, histogram) {
  const started = Date.now();
  for (;;) {
    const res = note(
      http.get(
        `${API}/v1/me/event-orders/${item.orderId}`,
        params("order_poll", { headers: auth(item.token) }),
      ),
      [200, 429],
    );
    const status = (json(res) || {}).status;
    if (status === want) {
      histogram.add(Date.now() - started);
      return true;
    }
    if (Date.now() - started > CONFIRM_WAIT_MS) return false;
    sleep(0.25);
  }
}

export function stormFlow(setupData) {
  const item = setupData.waiting[exec.scenario.iterationInTest % setupData.waiting.length];
  const kind = exec.scenario.iterationInTest % 10;
  const complete = (status, notify = true) =>
    note(
      http.post(
        `${STUB}/__stub/sessions/${item.session}/complete`,
        JSON.stringify({ status, notify }),
        params("stub_complete"),
      ),
      [200, 409],
    );

  if (kind <= 4) {
    // Paid: the stub notifies once; we replay the same body (a duplicate) and send an out-of-order "still pending" hint.
    complete("SUCCESS");
    post(hint(item.session, "SUCCESS"), "webhook");
    post(hint(item.session, "SUCCESS"), "webhook");
    post(hint(item.session, "PENDING"), "webhook");
    expectConfirmed(item, confirmMs);
  } else if (kind === 5) {
    // A hint arrives before the customer has paid, then the payment completes.
    post(hint(item.session, "SUCCESS"), "webhook");
    sleep(0.5);
    complete("SUCCESS");
    expectConfirmed(item, confirmMs);
  } else if (kind === 6) {
    // Paid, but the provider never notifies: only the polling path can confirm it (5, 10, 15 ... seconds).
    complete("SUCCESS", false);
    expectConfirmed(item, confirmSilentMs);
  } else if (kind === 7 || kind === 8) {
    // Declined, and a forged "SUCCESS" arrives for it afterwards. It must not confirm.
    complete("FAILED");
    post(hint(item.session, "SUCCESS"), "webhook");
    post(hint(item.session, "SUCCESS"), "webhook");
    sleep(Number(__ENV.FORGED_SETTLE_SECONDS || 8));
    const res = note(
      http.get(
        `${API}/v1/me/event-orders/${item.orderId}`,
        params("order_poll", { headers: auth(item.token) }),
      ),
      [200, 429],
    );
    const status = (json(res) || {}).status;
    check(res, {
      "a forged SUCCESS never confirms a declined payment": () =>
        status !== "CONFIRMED" && status !== "COMPLETED",
    });
    notConfirmed.add(1);
  } else {
    // Noise: notifications for sessions we never created, garbage and the wrong content type.
    post(hint(`UNKNOWN${item.session}`, "SUCCESS"), "webhook");
    post("not json", "webhook_bad", [400]);
    complete("SUCCESS");
    expectConfirmed(item, confirmMs);
  }
}

function expectConfirmed(item, histogram) {
  if (waitForOrder(item, "CONFIRMED", histogram)) confirmed.add(1);
  else confirmMissing.add(1);
}

export default stormFlow;
export const handleSummary = (d) => summaryTo("webhooks", d);
