// People waiting for a time at Habesha Braids, for the business's waitlist screens (console and business app) and for
// offering a time by hand. They ask for Sundays, when Hana does not work, so the waitlist's own sweep never finds a time
// for them and they stay waiting until the front desk offers one. Demo data only: local or staging stacks.
//
//   called by seed-demo.mjs after the customer signs in; to add them to a stack that is already seeded:
//   API_URL=... API_LOG=... PGDATABASE=... HABESHA_PHONE=+251911000101 node tools/demo/waitlist.mjs
import { fileURLToPath } from "node:url";
import { assertSafeTarget } from "../loadtest/lib/env.mjs";
import { api, signIn } from "../loadtest/lib/api.mjs";

/** The next `count` Sundays after today in Addis Ababa ("YYYY-MM-DD"). */
function sundays(count) {
  const today = new Date(Date.now() + 3 * 3_600_000); // Addis Ababa is UTC+3 all year
  const out = [];
  for (let d = 1; out.length < count; d++) {
    const day = new Date(
      Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + d),
    );
    if (day.getUTCDay() === 0) out.push(day.toISOString().slice(0, 10));
  }
  return out;
}

/**
 * Two waiting entries at `business` (`{ locationId, variantIds, staffId }` of Habesha Braids): `customer` (Selam,
 * signed in) for box braids with Hana on the next two Sunday mornings, and a second person (Meron, +251911000221) for
 * box braids with anyone on the next Sunday afternoon and evening.
 */
export async function seedWaitlist(business, customer) {
  const [first, second] = sundays(2);
  await api(
    "POST",
    "/v1/me/waitlist",
    {
      locationId: business.locationId,
      variantId: business.variantIds[0],
      staffId: business.staffId,
      days: [first, second],
      parts: ["MORNING"],
    },
    customer.token,
  );
  const meron = await signIn("MOBILE_APP", "+251911000221");
  await api("PATCH", "/v1/me", { firstName: "Meron", fatherName: "Haile" }, meron.token).catch(
    () => undefined,
  );
  await api(
    "POST",
    "/v1/me/waitlist",
    {
      locationId: business.locationId,
      variantId: business.variantIds[0],
      days: [first],
      parts: ["AFTERNOON", "EVENING"],
    },
    meron.token,
  );
  console.log("waitlist: Selam and Meron wait at Habesha Braids for", first, second);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  assertSafeTarget();
  const owner = await signIn("MOBILE_APP", process.env.HABESHA_PHONE ?? "+251911000101");
  const orgs = (await api("GET", "/v1/me", undefined, owner.token)).memberships;
  const orgId = orgs.find((m) => m.isOwner)?.orgId;
  const location = (await api("GET", `/v1/orgs/${orgId}/locations`, undefined, owner.token))
    .items[0];
  const services = (await api("GET", `/v1/orgs/${orgId}/services`, undefined, owner.token)).items;
  const braids = services.find((s) => s.name?.en === "Box braids");
  const staff = (await api("GET", `/v1/orgs/${orgId}/staff`, undefined, owner.token)).items;
  const customer = await signIn("MOBILE_APP", "+251911000201");
  await seedWaitlist(
    {
      locationId: location.id,
      variantIds: braids.variants.map((v) => v.id),
      staffId: staff.find((s) => s.displayName === "Hana")?.id,
    },
    customer,
  );
}
