// Prepares data through the real API (organizations, businesses, events, devices, buyers), the way tools/e2e does, with
// a few steps that need the database (staff roles, a date that is open now) done through psql when it is reachable.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { api, newPhone, signIn, sleep } from "./api.mjs";
import { config, REPO, ROOT } from "./env.mjs";
import * as db from "./db.mjs";
import { setEventCover } from "./photos.mjs";

/**
 * Where a seeded location is: a sub-city of Addis Ababa (its `code`, as the reference list gives it), the landmark that
 * describes the way there, and the pin the map shows (the API stores it with the place; the listing follows it).
 */
export const DEFAULT_PLACE = {
  locationName: "Bole",
  subCity: "BOLE",
  landmark: "Behind Edna Mall, second gate",
  geo: { latitude: 8.9962, longitude: 38.7869 },
};

/** The administrative area to put a place in: its sub-city of Addis Ababa when the list has it, else the first region. */
async function areaOf(subCity) {
  const regions = await api("GET", "/v1/ref/admin-areas?countryCode=ET");
  const addis = regions.items.find((a) => a.code === "AA") ?? regions.items[0];
  if (!subCity) return addis.id;
  const subs = await api("GET", `/v1/ref/admin-areas?countryCode=ET&parentId=${addis.id}`);
  return (subs.items.find((a) => a.code === subCity) ?? addis).id;
}

/**
 * A business with a menu, a stylist and opening hours: what search and availability need. Owner token included. `place`
 * is where its location is (the default is Bole, near Edna Mall).
 */
export async function seedBusiness(name, ownerPhone, { place = DEFAULT_PLACE } = {}) {
  const owner = await signIn("MOBILE_APP", ownerPhone);
  const token = owner.token;
  const categories = await api("GET", "/v1/ref/categories?kind=BUSINESS");
  const hair = categories.items.find((c) => c.code === "HAIR_SALON") ?? categories.items[0];
  const org = await api(
    "POST",
    "/v1/orgs",
    {
      displayName: name,
      kind: "BUSINESS",
      primaryCategoryId: hair.id,
      defaultLanguage: "am",
      description: {
        en: "Braids, colour and care in the heart of Bole.",
        am: "በቦሌ እምብርት ጸጉር ሹሩባ፣ ቀለም እና እንክብካቤ።",
      },
    },
    token,
  );
  const entity = await api(
    "POST",
    `/v1/orgs/${org.id}/legal-entities`,
    { countryCode: "ET", entityType: "PLC", registeredName: `${name} PLC`, taxRegime: "TOT" },
    token,
  );
  const adminAreaId = await areaOf(place.subCity);
  const hours = [1, 2, 3, 4, 5, 6].map((isoWeekday) => ({
    isoWeekday,
    opensAt: "08:00",
    closesAt: "20:00",
  }));
  const location = await api(
    "POST",
    `/v1/orgs/${org.id}/locations`,
    {
      name: place.locationName,
      legalEntityId: entity.id,
      timezone: "Africa/Addis_Ababa",
      phone: "+251911223344",
      address: {
        countryCode: "ET",
        adminAreaId,
        landmark: place.landmark,
        city: "Addis Ababa",
        ...(place.geo ? { geo: place.geo } : {}),
      },
      hours,
    },
    token,
  );
  const serviceCategory = (await api("GET", "/v1/ref/categories?kind=SERVICE")).items[0].id;
  const group = await api(
    "POST",
    `/v1/orgs/${org.id}/service-groups`,
    { name: { en: "Braids", am: "ሹሩባ" } },
    token,
  );
  const service = await api(
    "POST",
    `/v1/orgs/${org.id}/services`,
    {
      categoryId: serviceCategory,
      groupId: group.id,
      name: { en: "Box braids", am: "ቦክስ ሹሩባ" },
      description: {
        en: "Neat medium box braids, with or without extensions.",
        am: "ንጹሕ መካከለኛ ቦክስ ሹሩባ።",
      },
      variants: [
        {
          name: { en: "Medium", am: "መካከለኛ" },
          durationMinutes: 120,
          priceType: "FIXED",
          priceMinor: 180_000,
        },
        {
          name: { en: "Small", am: "ትንሽ" },
          durationMinutes: 180,
          priceType: "FIXED",
          priceMinor: 240_000,
        },
      ],
      locationIds: [location.id],
    },
    token,
  );
  await api(
    "POST",
    `/v1/orgs/${org.id}/services`,
    {
      categoryId: serviceCategory,
      name: { en: "Wash and blow-dry", am: "ማጠብ እና ማድረቅ" },
      variants: [{ durationMinutes: 45, priceType: "FIXED", priceMinor: 45_000 }],
      locationIds: [location.id],
    },
    token,
  );
  const staff = await api(
    "POST",
    `/v1/orgs/${org.id}/staff`,
    {
      displayName: "Hana",
      jobTitle: "Senior stylist",
      languages: ["am", "en"],
      locationIds: [location.id],
      serviceIds: [service.id],
    },
    token,
  );
  const effectiveFrom = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);
  await api(
    "PUT",
    `/v1/orgs/${org.id}/staff/${staff.id}/working-pattern`,
    {
      effectiveFrom,
      repeatWeeks: 1,
      entries: [1, 2, 3, 4, 5, 6].map((isoWeekday) => ({
        week: 1,
        locationId: location.id,
        isoWeekday,
        startsAt: "09:00",
        endsAt: "18:00",
      })),
    },
    token,
  );
  await api(
    "PUT",
    `/v1/orgs/${org.id}/booking-policies`,
    { cancellationWindowMinutes: 1440, lateCancelFeePercent: 50, deposit: { mode: "NONE" } },
    token,
  );
  const fresh = await api("GET", `/v1/orgs/${org.id}`, undefined, token);
  const made = await api("GET", `/v1/orgs/${org.id}/locations/${location.id}`, undefined, token);
  return {
    token,
    orgId: org.id,
    orgSlug: fresh.slug,
    locationId: location.id,
    locationSlug: made.slug,
    serviceId: service.id,
    variantIds: service.variants.map((v) => v.id),
    staffId: staff.id,
  };
}

// --- staff -------------------------------------------------------------------------------------------------------------

let staff;
const STAFF_FILE = `${ROOT}/.data/staff.json`;

/** Seconds left on a token (its `exp` claim), or 0 when it cannot be read. */
function secondsLeft(token) {
  try {
    const claims = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
    return claims.exp - Date.now() / 1000;
  } catch {
    return 0;
  }
}

/**
 * A token with the roles the kit needs (listing businesses, approving the first event of an organizer). With
 * `ADMIN_TOKEN` it is used as is; otherwise a new account is given the roles through the database (local, CI and any
 * environment whose database the operator can reach), which needs 31 seconds because a second code for one phone waits.
 * The token is kept in .data/staff.json while it is valid, so a second prepare does not wait again.
 */
export async function staffToken() {
  if (config.adminToken) return config.adminToken;
  if (existsSync(STAFF_FILE)) {
    const saved = JSON.parse(readFileSync(STAFF_FILE, "utf8"));
    if (saved.api === config.api && secondsLeft(saved.token) > 600) return saved.token;
  }
  staff ??= (async () => {
    const phone = newPhone();
    await signIn("MOBILE_APP", phone);
    for (const role of ["OPS_ADMIN", "MODERATOR"]) {
      execFileSync(`${REPO}/db/scripts/grant-staff-role.sh`, [phone, role, "ET"], {
        stdio: "ignore",
        env: {
          ...process.env,
          PGHOST: config.pg.host,
          PGPORT: String(config.pg.port),
          PGUSER: config.pg.user,
          PGDATABASE: config.pg.database,
          PGPASSWORD: config.pg.password,
        },
      });
    }
    await sleep(31_000);
    const token = (await signIn("ADMIN_CONSOLE", phone)).token;
    mkdirSync(`${ROOT}/.data`, { recursive: true });
    writeFileSync(STAFF_FILE, JSON.stringify({ api: config.api, token }));
    return token;
  })();
  return staff;
}

/** Owner asks to be listed; staff lists. Search shows the business at once. */
export async function listOnMarketplace(business, adminToken) {
  await api("PUT", `/v1/orgs/${business.orgId}/marketplace`, { requested: true }, business.token);
  await api(
    "POST",
    `/v1/admin/orgs/${business.orgId}/marketplace-decision`,
    { decision: "LIST", reason: "Listed for a load test." },
    adminToken,
  );
}

/** Verified business and a verified payout account, so it may take online payments (staging has the real rules). */
export function readyForPayments(orgId) {
  db.exec(`update tenant.organizations set verification_status = 'VERIFIED' where id = '${orgId}'`);
  db.exec(
    `update tenant.legal_entities set verification_status = 'VERIFIED' where org_id = '${orgId}'`,
  );
  db.exec(
    `insert into billing.fee_rules (market_id, org_id, fee_code, payer, applies_to, percent_bps, currency_code, vat_applies, valid_during) ` +
      `select (select id from ref.markets where code = 'ET'), '${orgId}', 'BOOKING_FEE', 'SELLER', array['SERVICE'], 1000, 'ETB', true, tstzrange('2026-01-01', null) ` +
      `where not exists (select 1 from billing.fee_rules where org_id = '${orgId}' and fee_code = 'BOOKING_FEE')`,
  );
}

// --- events ------------------------------------------------------------------------------------------------------------

/**
 * A published event of a new organizer, seven weeks ahead, in Addis Ababa. `tickets`: [{ name, pricing, priceMinor,
 * quantity, maxPerOrder, nameAm }] (`nameAm`: the Amharic name; without it the type has an English name only). Returns ids by ticket name. The first event of an organizer waits for staff review.
 * `cover`: { path, alt: { en, am } } puts a cover picture on the event before it is submitted.
 */
export async function seedEvent(name, tickets, { organizer, cover } = {}) {
  const owner = organizer ?? (await seedBusiness(`${name} organizer`));
  const base = `/v1/orgs/${owner.orgId}/events`;
  const title = name;
  const event = await api(
    "POST",
    base,
    { title, category: "MUSIC", kind: "SINGLE", sourceLanguage: "en" },
    owner.token,
  );
  await api(
    "PUT",
    `${base}/${event.id}/translations/en`,
    { title, summary: "An evening of live music.", description: "Doors at six." },
    owner.token,
  );
  await api(
    "PUT",
    `${base}/${event.id}/translations/am`,
    { title: "የሙዚቃ ምሽት", summary: "የቀጥታ ሙዚቃ ምሽት።" },
    owner.token,
  );
  const start = new Date(Date.now() + 49 * 86_400_000);
  start.setUTCHours(16, 0, 0, 0);
  await api(
    "PUT",
    `${base}/${event.id}/schedule`,
    {
      startsAt: start.toISOString(),
      endsAt: new Date(start.getTime() + 3 * 3_600_000).toISOString(),
      timezone: "Africa/Addis_Ababa",
    },
    owner.token,
  );
  await api("PUT", `${base}/${event.id}/venue`, { locationId: owner.locationId }, owner.token);
  const types = {};
  for (const t of tickets) {
    const made = await api(
      "POST",
      `${base}/${event.id}/ticket-types`,
      {
        name: { en: t.name, ...(t.nameAm ? { am: t.nameAm } : {}) },
        pricing: t.pricing ?? "FREE",
        priceMinor: t.pricing === "PAID" ? (t.priceMinor ?? 50_000) : 0,
        quantity: t.quantity,
        ...(t.maxPerOrder ? { maxPerOrder: t.maxPerOrder } : {}),
      },
      owner.token,
    );
    types[t.name] = made.id;
  }
  if (cover) await setEventCover(owner.orgId, owner.token, event.id, cover.path, cover.alt);
  await api("POST", `${base}/${event.id}/submit`, {}, owner.token);
  // A verified organizer's event is published at once and is no longer waiting for review (409): that is fine.
  await api(
    "POST",
    `/v1/admin/events/${event.id}/decision`,
    { decision: "APPROVE", reason: "Clear and complete." },
    await staffToken(),
  ).catch((error) => {
    if (error.status !== 409) throw error;
  });
  const listed = await api("GET", `/v1/public/events/${owner.orgSlug}/${event.slug}/tickets`);
  return {
    owner,
    orgId: owner.orgId,
    orgSlug: owner.orgSlug,
    eventId: event.id,
    eventSlug: event.slug,
    title,
    types,
    occurrenceId: listed.occurrenceId,
  };
}

/** Makes the event's date open now (the API only schedules ahead). Needs the database. */
export function openDoorNow(occurrenceId) {
  db.exec(
    `update events.occurrences set starts_at = now() - interval '1 hour', ends_at = now() + interval '3 hours' where id = '${occurrenceId}'`,
  );
}

/** Signs in `count` buyers (phone code), `concurrency` at a time. */
export async function seedBuyers(count, concurrency, pool, { phoneEnding } = {}) {
  return pool(Array.from({ length: count }), concurrency, async () => {
    const phone = newPhone(phoneEnding);
    const who = await signIn("WEB_MARKETPLACE", phone);
    await api("PATCH", "/v1/me", { firstName: "Load" }, who.token).catch(() => undefined);
    return { phone: who.phone, token: who.token };
  });
}
