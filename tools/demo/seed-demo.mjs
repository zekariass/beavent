// Demo data for looking at the platform by hand: three businesses, three events, a customer and a staff account, with FIXED
// phone numbers so you can sign in. It uses the load-test kit's set-up helpers (the real API, plus psql for a few steps),
// so the same safety rules apply: local or staging stacks only, never production. See ./README.md for how to run it.
//
// Status: this script was assembled from the three pieces that were run by hand on 9 Dec 2026 against a fresh local
// stack; it has not been run again as one script. If a step fails, the printed error names the request.
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { assertSafeTarget, config } from "../loadtest/lib/env.mjs";
import { api, signIn } from "../loadtest/lib/api.mjs";
import {
  listOnMarketplace,
  readyForPayments,
  seedBusiness,
  seedEvent,
  staffToken,
} from "../loadtest/lib/seed.mjs";

assertSafeTarget();
const REPO = resolve(fileURLToPath(import.meta.url), "../../..");

const OWNERS = [
  ["Habesha Braids", "+251911000101"],
  ["Meskel Barbers", "+251911000102"],
  ["Zen Spa Addis", "+251911000103"],
];
const CUSTOMER = "+251911000201";
const STAFF = "+251911000301";

/** Waits so a second sign-in code for the same phone is allowed (the API asks for 30 seconds between codes). */
const pause = (seconds) => new Promise((done) => setTimeout(done, seconds * 1000));

console.log(`API ${config.api} (log ${config.apiLog || "NOT SET: set API_LOG"})`);
const admin = await staffToken();

const businesses = [];
for (const [name, phone] of OWNERS) {
  const business = await seedBusiness(name, phone);
  await listOnMarketplace(business, admin);
  readyForPayments(business.orgId); // verified, so its events publish without waiting for review
  businesses.push({ ...business, name, phone });
  console.log("business", name, phone, `/${business.orgSlug}/${business.locationSlug}`);
}

const [habesha, meskel] = businesses;
const events = [
  await seedEvent(
    "Addis Jazz Night",
    [
      { name: "General", pricing: "PAID", priceMinor: 50_000, quantity: 200, maxPerOrder: 6 },
      {
        name: "Table for four",
        pricing: "PAID",
        priceMinor: 240_000,
        quantity: 20,
        maxPerOrder: 2,
      },
    ],
    { organizer: habesha },
  ),
  await seedEvent(
    "Free Community Meetup",
    [{ name: "Entry", pricing: "FREE", quantity: 100, maxPerOrder: 4 }],
    { organizer: habesha },
  ),
  await seedEvent(
    "Last Seats Comedy Show",
    [{ name: "General", pricing: "PAID", priceMinor: 30_000, quantity: 3, maxPerOrder: 2 }],
    { organizer: meskel },
  ),
];
for (const event of events)
  console.log("event", event.title, `/e/${event.orgSlug}/${event.eventSlug}`);

const customer = await signIn("MOBILE_APP", CUSTOMER);
await api("PATCH", "/v1/me", { firstName: "Selam", fatherName: "Tesfaye" }, customer.token).catch(
  (error) => console.log("customer profile not set:", String(error).slice(0, 120)),
);
console.log("customer", CUSTOMER);

// The admin console only lets a person in who already has a staff role: create the account, then grant the role.
await pause(31);
await signIn("MOBILE_APP", STAFF);
execFileSync(`${REPO}/db/scripts/grant-staff-role.sh`, [STAFF, "SUPER_ADMIN"], {
  stdio: "inherit",
  env: {
    ...process.env,
    PGHOST: config.pg.host,
    PGPORT: String(config.pg.port),
    PGUSER: config.pg.user,
    PGDATABASE: config.pg.database,
    PGPASSWORD: config.pg.password,
  },
});
console.log("staff", STAFF, "SUPER_ADMIN: sign in at the admin console path (/ops locally)");
