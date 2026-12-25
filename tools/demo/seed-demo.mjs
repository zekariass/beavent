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
import { api, signIn, stepUp } from "../loadtest/lib/api.mjs";
import { addGallery, setOrgCover } from "../loadtest/lib/photos.mjs";
import { seedEventReviews } from "./event-reviews.mjs";
import { seedWaitlist } from "./waitlist.mjs";
import {
  DEFAULT_PLACE,
  listOnMarketplace,
  readyForPayments,
  seedBusiness,
  seedEvent,
  staffToken,
} from "../loadtest/lib/seed.mjs";

assertSafeTarget();
const REPO = resolve(fileURLToPath(import.meta.url), "../../..");

// Where each business is: a sub-city of Addis Ababa, a landmark, and the pin the map shows (real coordinates of the
// landmark). The pin is part of the place; the marketplace listing follows it, so search by map area finds the business.
const OWNERS = [
  [
    "Habesha Braids",
    "+251911000101",
    {
      ...DEFAULT_PLACE,
      locationName: "Bole",
      subCity: "BOLE",
      landmark: "Near Bole Medhanialem Church, behind Edna Mall",
      geo: { latitude: 8.9967, longitude: 38.7871 },
    },
  ],
  [
    "Meskel Barbers",
    "+251911000102",
    {
      ...DEFAULT_PLACE,
      locationName: "Kazanchis",
      subCity: "KIRKOS",
      landmark: "Kazanchis, opposite the UN Economic Commission gate",
      geo: { latitude: 9.0157, longitude: 38.7637 },
    },
  ],
  [
    "Zen Spa Addis",
    "+251911000103",
    {
      ...DEFAULT_PLACE,
      locationName: "Piassa",
      subCity: "ARADA",
      landmark: "Piassa, next to the Taitu Hotel",
      geo: { latitude: 9.0359, longitude: 38.7512 },
    },
  ],
];
const VENDOR = ["Lalibela Catering", "+251911000104"];

// Demo photos (tools/demo/photos, credits in CREDITS.md): a cover and a gallery for each business and the vendor, a cover
// for each event. Every picture has alt text in both languages. Demo only: see ../demo/README.md.
const photo = (name) => resolve(REPO, "tools/demo/photos", `${name}.jpg`);
const ALT = {
  "beauty-updo": {
    en: "A braided updo seen from behind in a salon",
    am: "በሳሎን ውስጥ ከኋላ የሚታይ የተጠለፈ ጸጉር",
  },
  "beauty-henna": { en: "Hands decorated with henna", am: "በሂና የተጌጡ እጆች" },
  "beauty-salon-cut": {
    en: "A stylist trimming a customer's hair in the salon",
    am: "ጸጉር አስተካካይ በሳሎን ውስጥ የደንበኛን ጸጉር ሲያስተካክል",
  },
  "beauty-barber-fade": {
    en: "A barber styling a customer's hair",
    am: "ጸጉር አስተካካይ የደንበኛን ጸጉር ሲያበጅ",
  },
  "beauty-barber-beard": {
    en: "A barber trimming a customer's beard",
    am: "ጸጉር አስተካካይ የደንበኛን ጢም ሲያስተካክል",
  },
  "beauty-spa-beach": {
    en: "Massage beds under white drapes by the sea",
    am: "በባሕር ዳር በነጭ መጋረጃ የተሸፈኑ የማሳጅ አልጋዎች",
  },
  "beauty-oils": {
    en: "Bottles of jasmine oil beside roses",
    am: "ከጽጌረዳ አጠገብ የጃስሚን ዘይት ጠርሙሶች",
  },
  "beauty-salon-interior": {
    en: "Hair-washing chairs and basins in the salon",
    am: "በሳሎኑ ውስጥ ጸጉር መታጠቢያ ወንበሮች እና ገንዳዎች",
  },
  "event-jazz-band": {
    en: "A jazz band playing on stage",
    am: "የጃዝ ሙዚቃ ቡድን መድረክ ላይ ሲጫወት",
  },
  "event-conference-hall": {
    en: "A hall full of people at a community meeting",
    am: "በማኅበረሰብ ስብሰባ ላይ ሰዎች የሞሉበት አዳራሽ",
  },
  "event-stage-lights": {
    en: "A crowd in front of a lit stage at night",
    am: "ማታ በብርሃን ከተሞላ መድረክ ፊት የተሰበሰበ ሕዝብ",
  },
  "vendor-catering-buffet": {
    en: "A catering buffet with hot dishes being served",
    am: "ትኩስ ምግብ የሚቀርብበት የምግብ አገልግሎት ቡፌ",
  },
  "vendor-catering-skewers": {
    en: "Skewers of meat and vegetables ready for the grill",
    am: "ለጥብስ የተዘጋጀ በዘንግ የተሰካ ሥጋ እና አትክልት",
  },
};
const withAlt = (name) => [photo(name), ALT[name]];
const BUSINESS_PHOTOS = {
  "Habesha Braids": { cover: "beauty-updo", gallery: ["beauty-henna", "beauty-salon-cut"] },
  "Meskel Barbers": { cover: "beauty-barber-fade", gallery: ["beauty-barber-beard"] },
  "Zen Spa Addis": {
    cover: "beauty-spa-beach",
    gallery: ["beauty-oils", "beauty-salon-interior"],
  },
};
const VENDOR_PHOTOS = {
  cover: "vendor-catering-buffet",
  gallery: ["vendor-catering-skewers"],
};
const eventCover = (name) => ({ path: photo(name), alt: ALT[name] });

/** A cover and a gallery for an organization. Do it before it is listed, so the marketplace listing carries the cover. */
async function addPhotos({ orgId, token }, { cover, gallery }) {
  await setOrgCover(orgId, token, photo(cover));
  await addGallery(orgId, token, gallery.map(withAlt));
}
const CUSTOMER = "+251911000201";
const STAFF = "+251911000301";

/** An event vendor built through the API like an owner would: "Event services", the VENDOR capability, packages. */
async function seedVendor(name, ownerPhone) {
  const owner = await signIn("MOBILE_APP", ownerPhone);
  const token = owner.token;
  const categories = await api("GET", "/v1/ref/categories?kind=BUSINESS");
  const category = categories.items.find((c) => c.code === "EVENT_VENDOR") ?? categories.items[0];
  const org = await api(
    "POST",
    "/v1/orgs",
    {
      displayName: name,
      kind: "BUSINESS",
      primaryCategoryId: category.id,
      defaultLanguage: "am",
      description: {
        en: "Wedding, graduation and company-day catering across Addis Ababa.",
        am: "በአዲስ አበባ ለሠርግ፣ ለምረቃ እና ለድርጅት ዝግጅቶች የምግብ አገልግሎት።",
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
  const bole = await api(
    "GET",
    `/v1/ref/admin-areas?countryCode=ET&parentId=${regions.items.find((a) => a.code === "AA").id}`,
  );
  const location = await api(
    "POST",
    `/v1/orgs/${org.id}/locations`,
    {
      name: "Bole",
      legalEntityId: entity.id,
      timezone: "Africa/Addis_Ababa",
      phone: "+251911223355",
      address: {
        countryCode: "ET",
        adminAreaId: bole.items.find((a) => a.code === "BOLE").id,
        landmark: "Near Bole Medhanialem, behind the Skylight Hotel",
        city: "Addis Ababa",
        geo: { latitude: 8.997, longitude: 38.7878 },
      },
      hours: [1, 2, 3, 4, 5, 6].map((isoWeekday) => ({
        isoWeekday,
        opensAt: "08:00",
        closesAt: "20:00",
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
      categories: ["CATERING"],
      eventsPerDay: 2,
      minGuests: 20,
      maxGuests: 600,
      depositPercent: 30,
      freeCancelDays: 14,
      balanceDueDays: 1,
    },
    token,
  );
  for (const pkg of [
    ["Classic buffet", "ክላሲክ ቡፌ", "PER_GUEST", 65_000, 20, 600],
    ["Coffee ceremony", "የቡና ሥነ ሥርዓት", "FIXED", 950_000, undefined, undefined],
  ]) {
    await api(
      "POST",
      `/v1/orgs/${org.id}/vendor-packages`,
      {
        categoryCode: "CATERING",
        name: { en: pkg[0], am: pkg[1] },
        pricing: pkg[2],
        priceMinor: pkg[3],
        minGuests: pkg[4],
        maxGuests: pkg[5],
      },
      token,
    );
  }
  return { token, orgId: org.id };
}

/** Waits so a second sign-in code for the same phone is allowed (the API asks for 30 seconds between codes). */
const pause = (seconds) => new Promise((done) => setTimeout(done, seconds * 1000));

console.log(`API ${config.api} (log ${config.apiLog || "NOT SET: set API_LOG"})`);
const admin = await staffToken();

const businesses = [];
for (const [name, phone, place] of OWNERS) {
  const business = await seedBusiness(name, phone, { place });
  await addPhotos(business, BUSINESS_PHOTOS[name]);
  await listOnMarketplace(business, admin);
  readyForPayments(business.orgId); // verified, so its events publish without waiting for review
  businesses.push({ ...business, name, phone });
  console.log("business", name, phone, `/${business.orgSlug}/${business.locationSlug}`);
}

const [habesha, meskel] = businesses;

// The two businesses that hold events also say so: the console and the app show their event screens (Events, Reviews of events)
// for what a business does.
for (const organizer of [habesha, meskel])
  await api(
    "PUT",
    `/v1/orgs/${organizer.orgId}/capabilities`,
    { capabilities: ["APPOINTMENTS", "EVENTS"] },
    organizer.token,
  );

// The shared helper gives every event the same Amharic title ("የሙዚቃ ምሽት"). Each demo event gets its own text in both languages,
// so lists and detail pages can be checked in Amharic: the title of a result row is the Amharic one, not the English source.
const EVENT_TEXT = {
  "Addis Jazz Night": {
    en: {
      title: "Addis Jazz Night",
      summary: "An evening of live jazz in Bole.",
      description: "Doors at six. Two sets by local bands, with a break for food and drinks.",
    },
    am: {
      title: "የአዲስ አበባ ጃዝ ምሽት",
      summary: "በቦሌ የሚካሄድ የቀጥታ የጃዝ ሙዚቃ ምሽት።",
      description:
        "በሮች ከምሽቱ 12 ሰዓት ይከፈታሉ። በአገር ውስጥ ቡድኖች የሚቀርቡ ሁለት ዙር ሙዚቃዎች፣ በመካከል ለምግብና ለመጠጥ እረፍት ይኖራል።",
    },
  },
  "Free Community Meetup": {
    en: {
      title: "Free Community Meetup",
      summary: "Meet your neighbours over coffee.",
      description: "A relaxed morning for people who live and work nearby. Entry is free.",
    },
    am: {
      title: "ነጻ የጉርብትና ስብሰባ",
      summary: "ከጎረቤቶችዎ ጋር በቡና ይተዋወቁ።",
      description: "በአቅራቢያ ለሚኖሩና ለሚሠሩ ሰዎች የተዘጋጀ ዘና የሚያደርግ ጠዋት። መግቢያ ነጻ ነው።",
    },
  },
  "Last Seats Comedy Show": {
    en: {
      title: "Last Seats Comedy Show",
      summary: "Stand-up comedy with only a few seats left.",
      description: "Three comedians, one night. Come early: the room is small.",
    },
    am: {
      title: "የመጨረሻ ወንበሮች የቀልድ ትርዒት",
      summary: "ጥቂት ወንበሮች ብቻ የቀሩት የቀልድ ትርዒት።",
      description: "ሦስት ቀልደኞች፣ አንድ ምሽት። ቀደም ብለው ይምጡ፤ አዳራሹ ትንሽ ነው።",
    },
  },
};
async function writeEventText(event) {
  const text = EVENT_TEXT[event.title];
  if (!text) return;
  for (const [language, body] of Object.entries(text))
    await api(
      "PUT",
      `/v1/orgs/${event.orgId}/events/${event.eventId}/translations/${language}`,
      body,
      event.owner.token,
    );
}

const events = [
  await seedEvent(
    "Addis Jazz Night",
    [
      {
        name: "General",
        nameAm: "መደበኛ",
        pricing: "PAID",
        priceMinor: 50_000,
        quantity: 200,
        maxPerOrder: 6,
      },
      {
        name: "Table for four",
        nameAm: "ለአራት ሰው ጠረጴዛ",
        pricing: "PAID",
        priceMinor: 240_000,
        quantity: 20,
        maxPerOrder: 2,
      },
    ],
    { organizer: habesha, cover: eventCover("event-jazz-band") },
  ),
  await seedEvent(
    "Free Community Meetup",
    [{ name: "Entry", nameAm: "መግቢያ", pricing: "FREE", quantity: 100, maxPerOrder: 4 }],
    { organizer: habesha, cover: eventCover("event-conference-hall") },
  ),
  await seedEvent(
    "Last Seats Comedy Show",
    [
      {
        name: "General",
        nameAm: "መደበኛ",
        pricing: "PAID",
        priceMinor: 30_000,
        quantity: 3,
        maxPerOrder: 2,
      },
    ],
    { organizer: meskel, cover: eventCover("event-stage-lights") },
  ),
];
for (const event of events) await writeEventText(event);
for (const event of events)
  console.log("event", event.title, `/e/${event.orgSlug}/${event.eventSlug}`);

const customer = await signIn("MOBILE_APP", CUSTOMER);
await api("PATCH", "/v1/me", { firstName: "Selam", fatherName: "Tesfaye" }, customer.token).catch(
  (error) => console.log("customer profile not set:", String(error).slice(0, 120)),
);
console.log("customer", CUSTOMER);

// People waiting for a time at Habesha Braids (on Sundays, when nobody works there): the waitlist screens have entries
// and the front desk can offer them a time by hand.
await seedWaitlist(habesha, customer);

// An event vendor (docs/11) with packages and the whole life of a request: one waiting for its quote, one quoted, and one
// accepted with the deposit paid on the payment stub (a confirmed booking). The customer is Selam, signed in above.
const vendor = await seedVendor(...VENDOR);
await addPhotos(vendor, VENDOR_PHOTOS);
await listOnMarketplace(vendor, admin);
readyForPayments(vendor.orgId);
console.log("vendor", VENDOR[0], VENDOR[1]);
const eventDay = (daysAhead) =>
  new Date(Date.now() + 3 * 3600_000 + daysAhead * 86_400_000).toISOString().slice(0, 10);
const askVendor = (on, guests, eventType, notes) =>
  api(
    "POST",
    "/v1/me/quote-requests",
    {
      categoryCode: "CATERING",
      eventType,
      eventOn: eventDay(on),
      guests,
      place: "Near Bole Medhanialem, Skylight Hotel",
      notes,
      vendorIds: [vendor.orgId],
    },
    customer.token,
  );
const leadOf = async (requestId) =>
  (
    await api("GET", `/v1/orgs/${vendor.orgId}/quote-requests?state=NEW`, undefined, vendor.token)
  ).items.find((lead) => lead.requestId === requestId).id;
const quoteFor = async (requestId, unitPriceMinor, quantity, description, depositPercent) =>
  api(
    "POST",
    `/v1/orgs/${vendor.orgId}/quote-requests/${await leadOf(requestId)}/quote`,
    {
      description,
      pricing: "PER_GUEST",
      unitPriceMinor,
      quantity,
      depositPercent,
      note: "Tasting on request.",
    },
    vendor.token,
  );
await askVendor(25, 60, "BIRTHDAY", "Vegetarian options for ten guests, please.");
const quotedRequest = await askVendor(
  40,
  150,
  "WEDDING",
  "Injera, wat and salads; we will bring our own drinks.",
);
await quoteFor(quotedRequest.id, 65_000, 150, "Classic buffet for 150 guests", 30);
const bookedRequest = await askVendor(30, 80, "COMPANY", "Lunch for the whole team.");
const bookedQuote = await quoteFor(bookedRequest.id, 55_000, 80, "Team lunch for 80 guests", 30);
const accepted = await api(
  "POST",
  `/v1/me/quotes/${bookedQuote.id}/accept`,
  { language: "en" },
  customer.token,
);
const stub = process.env.ARIFPAY_STUB_URL ?? "http://localhost:8091";
await fetch(
  `${stub}/__stub/sessions/${String(accepted.payment.redirectUrl).split("/pay/")[1]}/complete`,
  {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ status: "SUCCESS" }),
  },
);
await api(
  "POST",
  `/v1/me/vendor-bookings/${accepted.bookingId}/payment/check`,
  undefined,
  customer.token,
);
console.log("vendor requests: one new, one quoted, one booked (deposit paid on the stub)");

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

// What the Help screens show for Ethiopia: the market's support contacts, through the admin API like the console does
// (it asks for a fresh code, so the staff member signs in again with the role and confirms). The values are FAKE but
// well formed (example.com is reserved, 011 000 0000 is not a real line); the hours are the owner's default for support:
// 08:00 to 18:00, Monday to Saturday (docs/HANDOFF.md, owner decisions of 9 Dec 2026).
await pause(31);
const staffSession = await signIn("ADMIN_CONSOLE", STAFF);
await pause(31);
const confirmed = await stepUp(STAFF, staffSession.token, "ADMIN_CONSOLE");
const markets = await api("GET", "/v1/admin/markets", undefined, staffSession.token);
const ethiopia = markets.items.find((market) => market.code === "ET");
await api(
  "PUT",
  `/v1/admin/markets/${ethiopia.id}/support-contacts`,
  {
    phone: "+251110000000",
    email: "support@example.com",
    hours: "08:00-18:00",
    days: "MON-SAT",
    escalation: "Demo: the pilot lead (fake contact for local data).",
    outOfHoursMessage: {
      en: "We are closed now. Leave a message and we will reply when we open.",
      am: "አሁን ዝግ ነን። መልዕክት ይተዉ፤ ስንከፍት እንመልስልዎታለን።",
    },
    reason: "Demo data for local testing.",
  },
  confirmed,
);
console.log("support contacts of ET set (fake demo values): GET /v1/public/support?market=ET");

// A past event with reviews, for the organizer's Reviews screens: two answered, one reported, one taken down by staff.
await seedEventReviews(habesha, admin);
