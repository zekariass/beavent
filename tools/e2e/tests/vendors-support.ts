import { codeCount, codeFor, newPhone } from "./support.ts";
import { api, query, readyForPayments, sql, stepUpToken, type SeededSalon } from "./seed.ts";

const API = process.env.API_URL ?? "http://localhost:8080";
const STUB = process.env.ARIFPAY_STUB_URL ?? "http://localhost:8091";

/** The local date in Addis Ababa, `daysAhead` days from now (the market's calendar day, docs/11 §2). */
export function addisDay(daysAhead: number): string {
  return new Date(Date.now() + 3 * 3600_000 + daysAhead * 86_400_000).toISOString().slice(0, 10);
}

/** A call whose status is part of the test (`api` throws for anything but 2xx). */
export async function call(
  method: string,
  path: string,
  body?: unknown,
  token?: string,
): Promise<{ status: number; body: any }> {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let parsed: unknown = text;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    // not JSON (an error page): keep the text
  }
  return { status: response.status, body: parsed };
}

export interface Person {
  phone: string;
  token: string;
  refresh: string;
}

/** Signs a new person in with a phone code (the `log` SMS provider) and sets their given name. */
export async function newCustomer(name: string, phone = newPhone()): Promise<Person> {
  const seen = codeCount(phone);
  const challenge = await api("POST", "/v1/auth/otp/request", {
    phone,
    purpose: "SIGN_IN",
    clientApp: "MOBILE_APP",
    channel: "SMS",
  });
  const signedIn = await api("POST", "/v1/auth/otp/verify", {
    challengeId: challenge.challengeId,
    code: await codeFor(phone, seen),
  });
  const token = signedIn.accessToken as string;
  await api("PATCH", "/v1/me", { displayName: name }, token).catch(() => undefined);
  return { phone, token, refresh: signedIn.refreshToken as string };
}

export interface SeededVendor {
  token: string;
  refresh: string;
  phone: string;
  orgId: string;
  locationId: string;
}

/**
 * An event vendor, built through the real API like an owner would do it: an organization of the "Event services"
 * category with the `VENDOR` capability, a legal entity and a base location, the vendor settings, a package, and
 * (database, as the review flow is not what is tested here) verified, able to be paid and listed on the marketplace.
 */
export async function seedVendor(
  name: string,
  options: {
    eventsPerDay?: number;
    depositPercent?: number;
    freeCancelDays?: number;
    categories?: string[];
  } = {},
): Promise<SeededVendor> {
  const owner = await newCustomer("Owner", newPhone());
  const token = owner.token;
  const categories = await api("GET", "/v1/ref/categories?kind=BUSINESS");
  const category =
    categories.items.find((c: { code: string }) => c.code === "EVENT_VENDOR") ??
    categories.items[0];
  const org = await api(
    "POST",
    "/v1/orgs",
    {
      displayName: name,
      kind: "BUSINESS",
      primaryCategoryId: category.id,
      defaultLanguage: "am",
      description: {
        en: "Weddings, graduations and company days across Addis Ababa.",
        am: "በአዲስ አበባ ሠርግ፣ ምረቃ እና የድርጅት ዝግጅቶች።",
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
  const regions = await api("GET", "/v1/ref/admin-areas?countryCode=ET");
  const location = await api(
    "POST",
    `/v1/orgs/${org.id}/locations`,
    {
      name: "Bole",
      legalEntityId: entity.id,
      timezone: "Africa/Addis_Ababa",
      phone: "+251911223344",
      address: {
        countryCode: "ET",
        adminAreaId: regions.items[0].id,
        landmark: "Near Bole Medhanialem, behind the Skylight Hotel",
        geo: { latitude: 8.997, longitude: 38.7878 },
      },
      hours: [1, 2, 3, 4, 5, 6].map((isoWeekday) => ({
        isoWeekday,
        opensAt: "09:00",
        closesAt: "18:00",
      })),
    },
    token,
  );
  await api("PUT", `/v1/orgs/${org.id}/capabilities`, { capabilities: ["VENDOR"] }, token);
  await api(
    "PUT",
    `/v1/orgs/${org.id}/vendor-profile`,
    {
      locationId: location.id,
      categories: options.categories ?? ["CATERING"],
      eventsPerDay: options.eventsPerDay ?? 2,
      minGuests: 20,
      maxGuests: 600,
      depositPercent: options.depositPercent ?? 30,
      freeCancelDays: options.freeCancelDays ?? 14,
      balanceDueDays: 1,
    },
    token,
  );
  readyForPayments({ orgId: org.id } as SeededSalon);
  sql(`update tenant.organizations set marketplace_status = 'LISTED' where id = '${org.id}'`);
  await api(
    "POST",
    `/v1/orgs/${org.id}/vendor-packages`,
    {
      categoryCode: (options.categories ?? ["CATERING"])[0],
      name: { en: "Classic buffet", am: "ክላሲክ ቡፌ" },
      description: { en: "Injera, wat and salads for the whole table.", am: "እንጀራ፣ ወጥ እና ሰላጣ።" },
      pricing: "PER_GUEST",
      priceMinor: 65_000,
      minGuests: 20,
      maxGuests: 600,
    },
    token,
  );
  return {
    token,
    refresh: owner.refresh,
    phone: owner.phone,
    orgId: org.id as string,
    locationId: location.id as string,
  };
}

/** A customer's request for catering on `on` to the given vendors. */
export async function askForQuotes(
  customer: Person,
  on: string,
  vendors: SeededVendor[],
  guests = 150,
): Promise<string> {
  const made = await api(
    "POST",
    "/v1/me/quote-requests",
    {
      categoryCode: "CATERING",
      eventType: "WEDDING",
      eventOn: on,
      guests,
      place: "Near Bole Medhanialem, Skylight Hotel",
      notes: "Vegetarian options for 30 guests, please.",
      vendorIds: vendors.map((v) => v.orgId),
    },
    customer.token,
  );
  return made.id as string;
}

/** The vendor's lead for a request (every inbox tab is searched, as the lead moves between them). */
export async function leadOf(vendor: SeededVendor, requestId: string): Promise<string> {
  for (const state of ["NEW", "QUOTED", "WON", "LOST"]) {
    const page = await api(
      "GET",
      `/v1/orgs/${vendor.orgId}/quote-requests?state=${state}`,
      undefined,
      vendor.token,
    );
    const lead = page.items.find((l: { requestId: string }) => l.requestId === requestId);
    if (lead) return lead.id as string;
  }
  throw new Error(`no lead for request ${requestId}`);
}

/** Br 650 a guest for 150 guests (Br 97,500) with the vendor's default 30 % deposit. */
export const buffet = (overrides: Record<string, unknown> = {}) => ({
  description: "Classic buffet for 150 guests",
  pricing: "PER_GUEST",
  unitPriceMinor: 65_000,
  quantity: 150,
  ...overrides,
});

export async function sendQuote(
  vendor: SeededVendor,
  requestId: string,
  overrides: Record<string, unknown> = {},
): Promise<string> {
  const lead = await leadOf(vendor, requestId);
  const sent = await api(
    "POST",
    `/v1/orgs/${vendor.orgId}/quote-requests/${lead}/quote`,
    buffet(overrides),
    vendor.token,
  );
  return sent.id as string;
}

/** Pays the session of an acceptance on the ArifPay stub and asks Beavent to check it. */
export async function payDeposit(customer: Person, accepted: any): Promise<any> {
  const stubSession = String(accepted.payment.redirectUrl).split("/pay/")[1];
  const done = await fetch(`${STUB}/__stub/sessions/${stubSession}/complete`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ status: "SUCCESS" }),
  });
  if (!done.ok) throw new Error(`stub: ${done.status} ${await done.text()}`);
  for (let i = 0; i < 40; i += 1) {
    const booking = await api(
      "POST",
      `/v1/me/vendor-bookings/${accepted.bookingId}/payment/check`,
      undefined,
      customer.token,
    );
    if (booking.status !== "HELD") return booking;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("the deposit was not confirmed");
}

/** Accepts a quote and pays its deposit; returns the confirmed booking. */
export async function acceptAndPay(customer: Person, quoteId: string) {
  const accepted = await api(
    "POST",
    `/v1/me/quotes/${quoteId}/accept`,
    { language: "en" },
    customer.token,
  );
  return { accepted, booking: await payDeposit(customer, accepted) };
}

/** Polls until `check` answers a truthy value (the vendor worker runs every few seconds in the test stack). */
export async function eventually<T>(
  what: string,
  check: () => Promise<T | false | undefined>,
  seconds = 60,
): Promise<T> {
  for (let i = 0; i < seconds * 2; i += 1) {
    const value = await check();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`timed out waiting for ${what}`);
}

export { query, sql, stepUpToken };
