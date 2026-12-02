#!/usr/bin/env node
// Prepares the data of a scenario through the real API and writes it to .data/<name>.json for the k6 scripts and for
// verify.mjs. Sizes are options; the defaults are small (a laptop). Staging sizes are in README.md.
//
//   node prepare.mjs catalog   --businesses 20 --events 3
//   node prepare.mjs onsale    --capacity 100 --buyers 150 [--paid]
//   node prepare.mjs webhooks  --orders 100
//   node prepare.mjs checkin   --tickets 300 --devices 8
//   node prepare.mjs pilot     (a small catalog + on-sale + door + webhooks together)
import { mkdirSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { api, newPhone, pool, sleep } from "./lib/api.mjs";
import { assertSafeTarget, config, ROOT } from "./lib/env.mjs";
import * as db from "./lib/db.mjs";
import {
  listOnMarketplace,
  openDoorNow,
  readyForPayments,
  seedBuyers,
  seedBusiness,
  seedEvent,
  staffToken,
} from "./lib/seed.mjs";

const DATA = `${ROOT}/.data`;
mkdirSync(DATA, { recursive: true });
const save = (name, data) => {
  writeFileSync(`${DATA}/${name}.json`, JSON.stringify(data));
  console.log(`wrote .data/${name}.json`);
};
const runId = () =>
  `${config.tag}-${new Date().toISOString().slice(5, 16).replace(/[-:T]/g, "")}-${Math.random().toString(36).slice(2, 5)}`;
const num = (value, fallback) => (value === undefined ? fallback : Number(value));

export async function catalog({ businesses = 20, events = 3, concurrency = 4 } = {}) {
  const id = runId();
  console.log(`catalog: ${businesses} businesses and ${events} events (${id})`);
  const admin = await staffToken();
  const made = await pool(
    Array.from({ length: businesses }, (_, i) => i),
    concurrency,
    async (i) => {
      const business = await seedBusiness(`${id} Salon ${i + 1}`);
      await listOnMarketplace(business, admin);
      const { token, ...rest } = business;
      void token;
      return { ...rest, name: `${id} Salon ${i + 1}` };
    },
  );
  const eventList = [];
  for (let i = 0; i < events; i += 1) {
    const e = await seedEvent(`${id} Concert ${i + 1}`, [
      { name: "General", pricing: "FREE", quantity: 500 },
    ]);
    eventList.push({
      orgSlug: e.orgSlug,
      eventSlug: e.eventSlug,
      eventId: e.eventId,
      title: e.title,
    });
  }
  const categories = (await api("GET", "/v1/ref/categories?kind=BUSINESS")).items.map(
    (c) => c.code,
  );
  return { runId: id, businesses: made, events: eventList, categories };
}

/** Free or paid tickets for one event, and the buyers who will fight for them. */
export async function onsale({
  capacity = 100,
  buyers = 150,
  paid = false,
  concurrency = 8,
  name,
} = {}) {
  const id = runId();
  console.log(`on-sale: ${capacity} ${paid ? "paid" : "free"} tickets, ${buyers} buyers (${id})`);
  const event = await seedEvent(name ?? `${id} On-sale`, [
    {
      name: "General",
      pricing: paid ? "PAID" : "FREE",
      priceMinor: 50_000,
      quantity: capacity,
      maxPerOrder: 4,
    },
  ]);
  if (paid) readyForPayments(event.orgId);
  const people = await seedBuyers(buyers, concurrency, pool);
  return {
    runId: id,
    paid,
    capacity,
    event: {
      orgId: event.orgId,
      orgSlug: event.orgSlug,
      eventSlug: event.eventSlug,
      eventId: event.eventId,
      occurrenceId: event.occurrenceId,
    },
    ticketTypeId: event.types.General,
    warmupTypeId: event.types["Warm-up"],
    buyers: people,
  };
}

/** Paid orders waiting for their payment: the storm hits these. */
export async function webhooks({ orders = 100, concurrency = 8 } = {}) {
  const data = await onsale({
    capacity: orders * 2,
    buyers: orders,
    paid: true,
    concurrency,
    name: `${runId()} Storm`,
  });
  return data;
}

/** An event whose date is open now with free tickets already issued, and paired offline-capable devices. */
export async function checkin({ tickets = 300, devices = 8, concurrency = 8 } = {}) {
  const id = runId();
  console.log(`check-in: ${tickets} tickets, ${devices} devices (${id})`);
  const perOrder = 4;
  const event = await seedEvent(`${id} Doors`, [
    { name: "General", pricing: "FREE", quantity: tickets + 50, maxPerOrder: perOrder },
  ]);
  openDoorNow(event.occurrenceId);
  const orders = Math.ceil(tickets / perOrder);
  const buyers = await seedBuyers(Math.max(1, Math.ceil(orders / 20)), concurrency, pool);
  // One buyer's orders go one after the other: a person's first two simultaneous orders for one organizer race to create
  // their client record and one is refused (see docs/ops/load-test-report.md, finding F2).
  await pool(buyers, concurrency, async (buyer, b) => {
    for (let i = b; i < orders; i += buyers.length) {
      const quantity = Math.min(perOrder, tickets - i * perOrder);
      await api(
        "POST",
        "/v1/me/event-orders",
        {
          organizerSlug: event.orgSlug,
          eventSlug: event.eventSlug,
          occurrenceId: event.occurrenceId,
          items: [{ ticketTypeId: event.types.General, quantity }],
        },
        buyer.token,
        { "X-Forwarded-For": `10.77.${b % 250}.${(i >> 8) + 1}` },
      );
    }
  });
  const deviceList = [];
  for (let d = 0; d < devices; d += 1) {
    const registered = await api(
      "POST",
      `/v1/orgs/${event.orgId}/events/${event.eventId}/devices`,
      { name: `Load gate ${d + 1}`, offlineEnabled: true },
      event.owner.token,
    );
    const paired = await api(
      "POST",
      "/v1/door/pair",
      {
        code: registered.pairingCode,
        installationId: `loadtest-${id}-${d}`.padEnd(12, "0"),
        platform: "ANDROID",
        appVersion: "loadtest",
        gateName: `Gate ${d + 1}`,
      },
      undefined,
      { "X-Forwarded-For": `10.88.0.${d + 1}` },
    );
    deviceList.push({ credential: paired.credential, gate: `Gate ${d + 1}` });
  }
  // The manifest is what a real device holds offline: the hash of every ticket's credential.
  const manifest = await api("GET", "/v1/door/manifest?limit=20000", undefined, undefined, {
    Authorization: `Device ${deviceList[0].credential}`,
  });
  const hashes = manifest.entries.filter((e) => e.status === "VALID").map((e) => e.hash);
  if (hashes.length < tickets)
    throw new Error(`The manifest has ${hashes.length} tickets, expected ${tickets}`);
  return {
    runId: id,
    tickets: hashes.length,
    event: { orgId: event.orgId, eventId: event.eventId, occurrenceId: event.occurrenceId },
    devices: deviceList,
    hashes,
  };
}

export async function main(argv) {
  assertSafeTarget();
  const [command, ...rest] = argv;
  const { values } = parseArgs({
    args: rest,
    options: {
      businesses: { type: "string" },
      events: { type: "string" },
      capacity: { type: "string" },
      buyers: { type: "string" },
      orders: { type: "string" },
      tickets: { type: "string" },
      devices: { type: "string" },
      paid: { type: "boolean" },
      concurrency: { type: "string" },
    },
  });
  const concurrency = num(values.concurrency, 4);
  switch (command) {
    case "catalog":
      save(
        "catalog",
        await catalog({
          businesses: num(values.businesses, 20),
          events: num(values.events, 3),
          concurrency,
        }),
      );
      break;
    case "onsale":
      save(
        "onsale",
        await onsale({
          capacity: num(values.capacity, 100),
          buyers: num(values.buyers, 150),
          paid: values.paid ?? false,
          concurrency,
        }),
      );
      break;
    case "webhooks":
      save("webhooks", await webhooks({ orders: num(values.orders, 100), concurrency }));
      break;
    case "checkin":
      save(
        "checkin",
        await checkin({
          tickets: num(values.tickets, 300),
          devices: num(values.devices, 8),
          concurrency,
        }),
      );
      break;
    case "pilot":
      save(
        "catalog",
        await catalog({ businesses: num(values.businesses, 20), events: 3, concurrency }),
      );
      save("onsale", await onsale({ capacity: 60, buyers: 80, concurrency }));
      save("checkin", await checkin({ tickets: 200, devices: 4, concurrency }));
      save("webhooks", await webhooks({ orders: 40, concurrency }));
      break;
    default:
      console.error(
        "usage: prepare.mjs catalog|onsale|webhooks|checkin|pilot [--businesses N --events N --capacity N --buyers N --orders N --tickets N --devices N --paid --concurrency N]",
      );
      process.exit(2);
  }
}

if (import.meta.main) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
void sleep;
void db;
void newPhone;
