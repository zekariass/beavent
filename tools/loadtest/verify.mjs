#!/usr/bin/env node
// Invariants after a run, read from the database (and the stub provider and the API's own metrics). Prints one line per
// check and a verdict. Usable alone:  node verify.mjs onsale|webhooks|checkin|search|availability|pilot
//
// The database role must see every tenant's rows (the system role, or any role with BYPASSRLS): row-level security
// would otherwise hide the very rows being checked.
import { readFileSync } from "node:fs";
import { config, ROOT } from "./lib/env.mjs";
import * as db from "./lib/db.mjs";
import { scrape, serverTime } from "./lib/metrics.mjs";
import { sleep } from "./lib/api.mjs";

const data = (name) => JSON.parse(readFileSync(`${ROOT}/.data/${name}.json`, "utf8"));
const metric = (summary, name, field = "count") => summary?.metrics?.[name]?.values?.[field];
const iso = (date) => date.toISOString();

class Report {
  checks = [];
  add(name, ok, detail = "", { informational = false } = {}) {
    this.checks.push({ name, ok, detail, informational });
    const mark = ok ? "PASS" : informational ? "note" : "FAIL";
    console.log(`  ${mark}  ${name}${detail ? `  (${detail})` : ""}`);
  }
  info(name, detail) {
    this.checks.push({ name, ok: true, detail, informational: true });
    console.log(`  info  ${name}  ${detail}`);
  }
  get ok() {
    return this.checks.every((c) => c.ok || c.informational);
  }
}

// --- search and availability ---------------------------------------------------------------------------------------

function serverSide(report, before, after, routes) {
  if (!before || !after) {
    report.info("server-side time", "skipped (set METRICS_TOKEN to the API's scrape token)");
    return;
  }
  for (const [label, uri, method, target] of routes) {
    const t = serverTime(before, after, uri, method);
    if (!t) continue;
    report.info(
      `server time ${label}`,
      `${t.count} requests, mean ${t.meanMs} ms, p95 under ${t.p95UnderMs ?? ">5000"} ms (histogram bucket; target ${target} ms), ${t.serverErrors} server errors`,
    );
    report.add(`${label}: no server errors counted by the API`, t.serverErrors === 0);
  }
}

async function verifySearch(report, ctx) {
  serverSide(report, ctx.before, await scrape(), [
    ["search", "/v1/public/search", "GET", 400],
    ["search pins", "/v1/public/search/pins", "GET", 400],
    ["search suggestions", "/v1/public/search/suggestions", "GET", 400],
  ]);
}

async function verifyAvailability(report, ctx) {
  serverSide(report, ctx.before, await scrape(), [
    ["availability", "/v1/public/locations/{locationId}/availability", "POST", 300],
  ]);
}

// --- inventory and orders of one ticket type ---------------------------------------------------------------------------

function inventory(report, label, { eventId, occurrenceId, ticketTypeId, capacity }) {
  const tickets = db.rows(
    `select status, count(*) from events.tickets where event_id = '${eventId}' group by 1`,
  );
  const valid = Number(tickets.find(([s]) => s === "VALID")?.[1] ?? 0);
  report.info(`${label} tickets`, tickets.map(([s, n]) => `${n} ${s}`).join(", ") || "none");
  report.add(
    `${label}: tickets never exceed the capacity`,
    valid <= capacity,
    `${valid} valid tickets, capacity ${capacity}`,
  );
  const buckets = db.rows(
    `select scope, capacity, sold, reserved, held from events.inventory_buckets where occurrence_id = '${occurrenceId}'`,
  );
  for (const [scope, cap, sold, reserved, held] of buckets) {
    report.add(
      `${label}: ${scope} bucket sold + reserved + held <= capacity, none negative`,
      Number(sold) + Number(reserved) + Number(held) <= Number(cap) &&
        Number(sold) >= 0 &&
        Number(reserved) >= 0 &&
        Number(held) >= 0,
      `capacity ${cap}, sold ${sold}, reserved ${reserved}, held ${held}`,
    );
  }
  const typeBucket = buckets.find(([scope]) => scope === "TICKET_TYPE");
  if (typeBucket) {
    report.add(
      `${label}: sold counter equals the valid tickets`,
      Number(typeBucket[2]) === valid,
      `counter ${typeBucket[2]}, tickets ${valid}`,
    );
    const pending = db.count(
      `select coalesce(sum(l.quantity * tt.admissions_per_unit), 0) from commerce.order_lines l join commerce.orders o on o.id = l.order_id ` +
        `join events.ticket_types tt on tt.id = l.ticket_type_id where l.ticket_type_id = '${ticketTypeId}' and l.line_type = 'TICKET' and o.status = 'PENDING_PAYMENT'`,
    );
    report.add(
      `${label}: reserved counter equals the unpaid orders waiting`,
      Number(typeBucket[3]) === pending,
      `counter ${typeBucket[3]}, waiting orders hold ${pending}`,
    );
  }
  const dupLines = db.count(
    `select count(*) from (select 1 from events.tickets where event_id = '${eventId}' group by order_line_id, unit_index, admission_index having count(*) > 1) x`,
  );
  const dupCreds = db.count(
    `select count(*) - count(distinct credential_hash) from events.tickets where event_id = '${eventId}'`,
  );
  const dupSerials = db.count(
    `select count(*) - count(distinct serial) from events.tickets where event_id = '${eventId}'`,
  );
  report.add(
    `${label}: no duplicate tickets`,
    dupLines + dupCreds + dupSerials === 0,
    `${dupLines} repeated units, ${dupCreds} repeated credentials, ${dupSerials} repeated serials`,
  );
  return valid;
}

/** Orders against payments against tickets, for the orders that bought `ticketTypeId`. */
function reconcile(report, label, ticketTypeId) {
  const orders = db.rows(
    `select o.id, o.status, o.total_minor, o.paid_minor, ` +
      `(select coalesce(sum(l.quantity * tt.admissions_per_unit), 0) from commerce.order_lines l join events.ticket_types tt on tt.id = l.ticket_type_id where l.order_id = o.id and l.line_type = 'TICKET') as expected, ` +
      `(select count(*) from events.tickets t where t.order_id = o.id and t.status = 'VALID') as issued, ` +
      `coalesce((select sum(i.captured_minor) from payments.payment_intents i where i.order_id = o.id and i.status = 'SUCCEEDED'), 0) as captured, ` +
      `(select count(*) from payments.payment_attempts a join payments.payment_intents i on i.id = a.intent_id where i.order_id = o.id and a.status = 'SUCCEEDED') as paid_attempts ` +
      `from commerce.orders o where exists (select 1 from commerce.order_lines l where l.order_id = o.id and l.ticket_type_id = '${ticketTypeId}')`,
  );
  const bad = { tickets: [], unconfirmedTickets: [], payment: [], doublePaid: [] };
  let confirmed = 0;
  for (const [id, status, total, paid, expected, issued, captured, paidAttempts] of orders) {
    const isConfirmed = status === "CONFIRMED" || status === "COMPLETED";
    if (isConfirmed) {
      confirmed += 1;
      if (Number(issued) !== Number(expected)) bad.tickets.push(id);
      if (
        Number(total) > 0 &&
        (Number(captured) !== Number(total) || Number(paid) !== Number(total))
      )
        bad.payment.push(id);
    } else if (Number(issued) > 0) bad.unconfirmedTickets.push(id);
    if (Number(paidAttempts) > 1) bad.doublePaid.push(id);
    if (!isConfirmed && Number(captured) > 0) bad.payment.push(id);
  }
  const byStatus = {};
  for (const o of orders) byStatus[o[1]] = (byStatus[o[1]] ?? 0) + 1;
  report.info(
    `${label} orders`,
    `${orders.length}: ${Object.entries(byStatus)
      .map(([s, n]) => `${n} ${s}`)
      .join(", ")}`,
  );
  report.add(
    `${label}: a confirmed order has exactly the tickets it bought`,
    bad.tickets.length === 0,
    bad.tickets.length
      ? `${bad.tickets.length} orders, e.g. ${bad.tickets[0]}`
      : `${confirmed} orders`,
  );
  report.add(
    `${label}: no tickets exist for an order that is not confirmed`,
    bad.unconfirmedTickets.length === 0,
    bad.unconfirmedTickets.length ? bad.unconfirmedTickets[0] : "",
  );
  report.add(
    `${label}: payments match orders (captured = total, none for unconfirmed orders)`,
    bad.payment.length === 0,
    bad.payment.length ? `${bad.payment.length} orders, e.g. ${bad.payment[0]}` : "",
  );
  report.add(`${label}: no order was paid twice`, bad.doublePaid.length === 0);
  return { orders, confirmed };
}

function ledger(report, since) {
  const unbalanced = db.count(
    `select count(*) from (select e.transaction_id from ledger.entries e join ledger.transactions t on t.id = e.transaction_id ` +
      `where t.occurred_at >= '${iso(since)}' group by e.transaction_id, e.currency_code having sum(e.amount_minor) <> 0) x`,
  );
  report.add(
    "ledger: every transaction since the start of the run balances to zero",
    unbalanced === 0,
    `${unbalanced} unbalanced`,
  );
}

async function verifyOnsale(report, ctx, { name = "onsale" } = {}) {
  const d = data(name);
  const { eventId, occurrenceId } = d.event;
  const k6 = ctx.k6Summary;
  if (d.paid) await settlePayments(report, ctx, d);
  const valid = inventory(report, "on-sale", {
    eventId,
    occurrenceId,
    ticketTypeId: d.ticketTypeId,
    capacity: d.capacity,
  });
  const { orders } = reconcile(report, "on-sale", d.ticketTypeId);
  if (k6) {
    const placed = metric(k6, "orders_placed");
    const tickets = metric(k6, "tickets_placed");
    if (placed !== undefined) {
      const dbTickets = db.count(
        `select coalesce(sum(l.quantity), 0) from commerce.order_lines l where l.ticket_type_id = '${d.ticketTypeId}' and l.line_type = 'TICKET'`,
      );
      report.add(
        "on-sale: every order the buyers were told about exists, and no other",
        orders.length === placed && dbTickets === tickets,
        `k6 saw ${placed} orders / ${tickets} tickets; database has ${orders.length} / ${dbTickets}`,
      );
    }
    report.info(
      "on-sale answers",
      `placed ${placed ?? 0}, sold out ${metric(k6, "orders_sold_out") ?? 0}, rate limited ${metric(k6, "orders_rate_limited") ?? 0}, server errors ${metric(k6, "server_errors") ?? 0}`,
    );
    report.add(
      "on-sale: no server error and every refusal is a clean SOLD_OUT or RATE_LIMITED",
      (metric(k6, "server_errors") ?? 0) === 0 &&
        (metric(k6, "unexpected_responses", "rate") ?? 0) === 0,
    );
  }
  report.info("on-sale result", `${valid} of ${d.capacity} tickets valid`);
  ledger(report, ctx.startedAt);
  serverSide(report, ctx.before, await scrape(), [
    ["event quote", "/v1/public/events/{organizerSlug}/{eventSlug}/quote", "POST", 250],
    ["place order", "/v1/me/event-orders", "POST", 250],
  ]);
}

/** Paid orders: wait for the notifications to be dealt with and the paid sessions to be confirmed. */
async function settlePayments(report, ctx, d) {
  const deadline = Date.now() + Number(process.env.DRAIN_TIMEOUT_MS ?? 120_000);
  const started = Date.now();
  const pending = () =>
    db.count(
      `select count(*) from payments.webhook_events where received_at >= '${iso(ctx.startedAt)}' and status in ('RECEIVED','FAILED')`,
    );
  while (pending() > 0 && Date.now() < deadline) await sleep(1000);
  report.add(
    "notifications: all dealt with",
    pending() === 0,
    `drained ${(Date.now() - started) / 1000} s after the run ended`,
  );
  // Sessions paid on the stub must end as confirmed orders (the worker also polls, so give it its schedule).
  for (;;) {
    const waiting = await unconfirmedPaid(d);
    if (waiting === 0 || Date.now() > deadline) {
      report.add(
        "payments: every session the provider says was paid is a confirmed order",
        waiting === 0,
        waiting ? `${waiting} not confirmed yet` : "",
      );
      return;
    }
    await sleep(1000);
  }
}

async function unconfirmedPaid(d) {
  const state = await (await fetch(`${config.stub}/__stub/state`)).json();
  const paid = new Set(
    state.sessions
      .filter((s) => s.transaction?.transactionStatus === "SUCCESS")
      .map((s) => s.sessionId),
  );
  if (paid.size === 0) return 0;
  const rows = db.rows(
    `select a.provider_reference, o.status from payments.payment_attempts a join payments.payment_intents i on i.id = a.intent_id ` +
      `join commerce.orders o on o.id = i.order_id where exists (select 1 from commerce.order_lines l where l.order_id = o.id and l.ticket_type_id = '${d.ticketTypeId}')`,
  );
  return rows.filter(
    ([ref, status]) => paid.has(ref) && status !== "CONFIRMED" && status !== "COMPLETED",
  ).length;
}

// --- webhooks --------------------------------------------------------------------------------------------------------------

async function verifyWebhooks(report, ctx, { name = "webhooks" } = {}) {
  const d = data(name);
  const since = iso(ctx.startedAt);
  const sent = db.count(
    `select count(*) from payments.webhook_events where received_at >= '${since}'`,
  );
  await settlePayments(report, ctx, d);
  const byStatus = db.rows(
    `select status, count(*) from payments.webhook_events where received_at >= '${since}' group by 1 order by 1`,
  );
  report.info(
    "notifications stored",
    `${sent}: ${byStatus.map(([s, n]) => `${n} ${s}`).join(", ")} (exact duplicates are stored once)`,
  );
  report.add(
    "notifications: none failed or dead",
    !byStatus.some(([s]) => s === "FAILED" || s === "DEAD"),
    byStatus
      .filter(([s]) => s === "FAILED" || s === "DEAD")
      .map((r) => r.join("="))
      .join(", "),
  );
  const lag = db.rows(
    `select count(*), coalesce(round(extract(epoch from percentile_cont(0.5) within group (order by processed_at - received_at))::numeric, 2), 0), ` +
      `coalesce(round(extract(epoch from percentile_cont(0.95) within group (order by processed_at - received_at))::numeric, 2), 0), ` +
      `coalesce(round(extract(epoch from max(processed_at - received_at))::numeric, 2), 0) ` +
      `from payments.webhook_events where received_at >= '${since}' and processed_at is not null`,
  )[0];
  report.info(
    "receive-to-processed lag (database)",
    `${lag[0]} processed, median ${lag[1]} s, p95 ${lag[2]} s, max ${lag[3]} s`,
  );
  report.add("lag stays bounded: p95 under 30 s", Number(lag[2]) < 30, `p95 ${lag[2]} s`, {
    informational: true,
  });

  inventory(report, "storm", {
    eventId: d.event.eventId,
    occurrenceId: d.event.occurrenceId,
    ticketTypeId: d.ticketTypeId,
    capacity: d.capacity,
  });
  const { orders } = reconcile(report, "storm", d.ticketTypeId);

  // What the provider says against what we recorded.
  const state = await (await fetch(`${config.stub}/__stub/state`)).json();
  const provider = new Map(
    state.sessions.map((s) => [s.sessionId, s.transaction?.transactionStatus ?? "PENDING"]),
  );
  const rows = db.rows(
    `select a.provider_reference, a.status, i.status, o.status from payments.payment_attempts a join payments.payment_intents i on i.id = a.intent_id ` +
      `join commerce.orders o on o.id = i.order_id where exists (select 1 from commerce.order_lines l where l.order_id = o.id and l.ticket_type_id = '${d.ticketTypeId}')`,
  );
  const wrong = [];
  let paid = 0;
  for (const [ref, attempt, intent, order] of rows) {
    const theirs = provider.get(ref);
    if (theirs === undefined) continue;
    const confirmed = order === "CONFIRMED" || order === "COMPLETED";
    if (theirs === "SUCCESS") {
      paid += 1;
      if (!(attempt === "SUCCEEDED" && intent === "SUCCEEDED" && confirmed))
        wrong.push(`${ref}: provider SUCCESS, ours ${attempt}/${intent}/${order}`);
    } else if (attempt === "SUCCEEDED" || intent === "SUCCEEDED" || confirmed) {
      wrong.push(`${ref}: provider ${theirs}, ours ${attempt}/${intent}/${order}`);
    }
  }
  report.add(
    "payments: ours agree with the provider's, session by session (forged SUCCESS hints never confirm)",
    wrong.length === 0,
    wrong.length
      ? `${wrong.length} differ, e.g. ${wrong[0]}`
      : `${rows.length} sessions, ${paid} paid`,
  );
  const duplicates = db.count(
    `select count(*) from payments.payment_attempts where status = 'SUCCEEDED_DUPLICATE' and initiated_at >= '${since}'`,
  );
  report.add(
    "payments: no payment was recorded twice",
    duplicates === 0,
    `${duplicates} duplicates`,
  );
  ledger(report, ctx.startedAt);

  if (ctx.k6Summary) {
    report.info(
      "confirmation after the notification (k6)",
      `p50 ${fmt(metric(ctx.k6Summary, "confirm_after_webhook_ms", "med"))} ms, p95 ${fmt(metric(ctx.k6Summary, "confirm_after_webhook_ms", "p(95)"))} ms, max ${fmt(metric(ctx.k6Summary, "confirm_after_webhook_ms", "max"))} ms; without a notification (polling) p95 ${fmt(metric(ctx.k6Summary, "confirm_without_webhook_ms", "p(95)"))} ms`,
    );
  }
  const after = await scrape();
  if (ctx.before && after) {
    const dCount = (name) =>
      (after[name]?.reduce((a, s) => a + s.value, 0) ?? 0) -
      (ctx.before[name]?.reduce((a, s) => a + s.value, 0) ?? 0);
    const count = dCount("beavent_webhook_processing_lag_seconds_count");
    const sum = dCount("beavent_webhook_processing_lag_seconds_sum");
    if (count > 0)
      report.info(
        "lag metric (beavent_webhook_processing_lag_seconds)",
        `${count} observations, mean ${(sum / count).toFixed(2)} s`,
      );
  }
  void orders;
}

const fmt = (v) => (v === undefined ? "-" : Math.round(v));

// --- check-in sync ---------------------------------------------------------------------------------------------------------

async function verifyCheckin(report, ctx, { name = "checkin" } = {}) {
  const d = data(name);
  const { eventId, occurrenceId } = d.event;
  const k6 = ctx.k6Summary;
  const scans = db.count(
    `select count(*) from events.scans where occurrence_id = '${occurrenceId}'`,
  );
  const sent = metric(k6, "scans_sent_unique");
  if (sent !== undefined)
    report.add(
      "sync is idempotent: one row per scan sent, however many times a batch was retried",
      scans === sent,
      `${sent} distinct scans sent, ${scans} rows`,
    );
  const results = db.rows(
    `select result, count(*) from events.scans where occurrence_id = '${occurrenceId}' group by 1 order by 2 desc`,
  );
  report.info("scan results", results.map(([r, n]) => `${n} ${r}`).join(", "));
  const twice = db.count(
    `select count(*) from (select ticket_id from events.scans where occurrence_id = '${occurrenceId}' and result = 'ADMITTED' group by ticket_id having count(*) > 1) x`,
  );
  report.add("a ticket is admitted once", twice === 0, `${twice} tickets admitted more than once`);
  const admitted = db.count(
    `select count(distinct ticket_id) from events.scans where occurrence_id = '${occurrenceId}' and result = 'ADMITTED'`,
  );
  const admissions = db.count(
    `select count(*) from events.admissions where occurrence_id = '${occurrenceId}'`,
  );
  report.add(
    "admissions agree with the scans",
    admissions === admitted,
    `${admissions} admission rows, ${admitted} admitted tickets`,
  );
  const missed = db.count(
    `select count(*) from events.scans s join events.admissions a on a.ticket_id = s.ticket_id and a.occurrence_id = s.occurrence_id ` +
      `join events.scans fs on fs.id = a.first_scan_id where s.occurrence_id = '${occurrenceId}' and s.was_offline and s.direction = 'IN' and s.device_result = 'ADMITTED' ` +
      `and s.id <> fs.id and s.device_id <> fs.device_id and s.result not in ('CONFLICT','VOID','WRONG_OCCURRENCE','NOT_YET_OPEN')`,
  );
  report.add(
    "a second device that also let the ticket in is flagged CONFLICT",
    missed === 0,
    `${missed} unflagged`,
  );
  const conflicts = db.count(
    `select count(*) from events.scans where occurrence_id = '${occurrenceId}' and result = 'CONFLICT' and detail = 'OFFLINE_DOUBLE_ADMISSION'`,
  );
  const recorded = db.count(
    `select count(*) from events.scan_conflicts where occurrence_id = '${occurrenceId}'`,
  );
  report.add(
    "every double admission is recorded for the organizer",
    recorded >= conflicts,
    `${conflicts} flagged, ${recorded} conflict rows`,
  );
  report.info("conflicts", `${conflicts} double admissions flagged`);
  const tickets = db.count(
    `select count(*) from events.tickets where event_id = '${eventId}' and status = 'VALID'`,
  );
  report.add(
    "no ticket was changed by scanning",
    tickets === d.tickets,
    `${tickets} valid tickets, ${d.tickets} issued`,
  );
  if (k6) {
    report.add(
      "a replayed batch always gets the first answers",
      (metric(k6, "replay_mismatches") ?? 0) === 0,
    );
    report.add("no server error", (metric(k6, "server_errors") ?? 0) === 0);
  }
  serverSide(report, ctx.before, await scrape(), [["scans", "/v1/door/scans", "POST", 150]]);
}

// --- entry -----------------------------------------------------------------------------------------------------------------

export async function verify(scenario, ctx = {}) {
  ctx.startedAt ??= new Date(Date.now() - 3600_000);
  const report = new Report();
  switch (scenario) {
    case "search":
      await verifySearch(report, ctx);
      break;
    case "availability":
      await verifyAvailability(report, ctx);
      break;
    case "onsale":
    case "onsale-paid":
      await verifyOnsale(report, ctx);
      break;
    case "webhooks":
      await verifyWebhooks(report, ctx);
      break;
    case "checkin":
      await verifyCheckin(report, ctx);
      break;
    case "pilot":
      console.log(" on-sale");
      await verifyOnsale(report, ctx);
      console.log(" webhooks");
      await verifyWebhooks(report, ctx);
      console.log(" check-in");
      await verifyCheckin(report, ctx);
      console.log(" browsing");
      await verifySearch(report, ctx);
      await verifyAvailability(report, ctx);
      break;
    default:
      throw new Error(`unknown scenario ${scenario}`);
  }
  console.log(`\n  ${report.ok ? "all invariants hold" : "INVARIANTS BROKEN"}`);
  return { ok: report.ok, checks: report.checks };
}

if (import.meta.main) {
  const scenario = process.argv[2];
  const summaryFile = `${ROOT}/.results/${scenario === "onsale-paid" ? "onsale" : scenario}.k6.json`;
  let k6Summary;
  try {
    k6Summary = JSON.parse(readFileSync(summaryFile, "utf8"));
  } catch {
    // verifying without a k6 run: the cross-checks against the counters are skipped
  }
  const result = await verify(scenario, {
    k6Summary,
    startedAt: process.env.SINCE ? new Date(process.env.SINCE) : undefined,
  });
  process.exit(result.ok ? 0 : 1);
}
