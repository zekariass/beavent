// Event reviews for the organizer's Reviews screen: a past event whose five attendees were admitted at the door and then
// reviewed it, so the organizer sees reviews to read, answer and report. It goes through the real API like the rest of the
// seed (buy a free ticket, scan it at a paired door device, move the date into the past with psql, write the review), so
// the rules of who may review are the real ones. Demo data only: local or staging stacks, never production.
//
//   called by seed-demo.mjs at the end of the seed; to add them to a stack that is already seeded:
//   API_URL=... API_LOG=... PGDATABASE=... node tools/demo/event-reviews.mjs
import { fileURLToPath } from "node:url";
import { assertSafeTarget, config } from "../loadtest/lib/env.mjs";
import { api, signIn } from "../loadtest/lib/api.mjs";
import * as db from "../loadtest/lib/db.mjs";
import { openDoorNow, seedEvent, staffToken } from "../loadtest/lib/seed.mjs";

/** The people who went (fixed phones, so a second run does not make more of them). Names as the API shows them. */
const ATTENDEES = [
  {
    phone: "+251911000211",
    first: "Hana",
    father: "Tadesse",
    rating: 5,
    language: "en",
    body: "Easy to follow, and our guide knew every corner of the old city. We finished with coffee on a rooftop.",
    reply: "Thank you, Hana. The rooftop coffee stays in the walk.",
  },
  {
    phone: "+251911000212",
    first: "Dawit",
    father: "Bekele",
    rating: 4,
    language: "am",
    body: "ጥሩ ጉዞ ነበር። መነሻውን ቦታ ለማግኘት ግን ትንሽ ተቸግረን ነበር።",
  },
  {
    phone: "+251911000213",
    first: "Selam",
    father: "Girma",
    rating: 1,
    language: "en",
    body: "The organizer is a thief and everyone in this city knows it.",
    report: { reason: "HARASSMENT", details: "Attacks a person; says nothing about the walk." },
  },
  {
    phone: "+251911000214",
    first: "Mulu",
    father: "Alemu",
    rating: 5,
    language: "am",
    body: "ምርጥ ነበር! ፎቶዎቹ ሁሉ ቆንጆ ሆነው ወጥተዋል።",
    reply: "እናመሰግናለን ሙሉ! በሚቀጥለው ጉዞ እንገናኝ።",
  },
  { phone: "+251911000215", first: "Abel", father: "Kebede", rating: 3, language: "en" },
];

/**
 * Creates the past event "Old City Photo Walk" for `organizer` (`{ orgId, orgSlug, locationId, token }` of a verified
 * business) with five reviews: two answered, one reported (it attacks a person), one with no words, and one that staff
 * took down when `staff` (a staff token) is given.
 */
export async function seedEventReviews(organizer, staff) {
  const event = await seedEvent(
    "Old City Photo Walk",
    [{ name: "Entry", nameAm: "መግቢያ", pricing: "FREE", quantity: 40, maxPerOrder: 2 }],
    { organizer },
  );
  for (const [language, body] of Object.entries({
    en: {
      title: "Old City Photo Walk",
      summary: "Two hours of photography through the old city with a local guide.",
      description: "Bring a phone or a camera. We walk slowly and stop for coffee.",
    },
    am: {
      title: "የአሮጌው ከተማ የፎቶ ጉዞ",
      summary: "ከአካባቢው አስጎብኚ ጋር በአሮጌው ከተማ የሁለት ሰዓት የፎቶ ጉዞ።",
      description: "ስልክ ወይም ካሜራ ይዘው ይምጡ። ቀስ ብለን እንጓዛለን፤ ለቡናም እንቆማለን።",
    },
  }))
    await api(
      "PUT",
      `/v1/orgs/${event.orgId}/events/${event.eventId}/translations/${language}`,
      body,
      organizer.token,
    );
  openDoorNow(event.occurrenceId);

  // A door device at the gate, paired as the app pairs it.
  const registered = await api(
    "POST",
    `/v1/orgs/${event.orgId}/events/${event.eventId}/devices`,
    { name: "Demo gate", offlineEnabled: true },
    organizer.token,
  );
  const paired = await api("POST", "/v1/door/pair", {
    code: registered.pairingCode,
    installationId: `demo-gate-${event.eventId}`.slice(0, 40).padEnd(12, "0"),
    platform: "ANDROID",
    appVersion: "demo",
    gateName: "Main gate",
  });

  const people = [];
  for (const who of ATTENDEES) {
    const session = await signIn("MOBILE_APP", who.phone);
    await api("PATCH", "/v1/me", { firstName: who.first, fatherName: who.father }, session.token);
    const order = await api(
      "POST",
      "/v1/me/event-orders",
      {
        organizerSlug: event.orgSlug,
        eventSlug: event.eventSlug,
        occurrenceId: event.occurrenceId,
        items: [{ ticketTypeId: event.types.Entry, quantity: 1 }],
      },
      session.token,
    );
    const list = await api("GET", `/v1/me/tickets?orderId=${order.id}`, undefined, session.token);
    const ticket = await api("GET", `/v1/me/tickets/${list.items[0].id}`, undefined, session.token);
    await api(
      "POST",
      "/v1/door/scans",
      {
        scans: [
          {
            clientScanId: crypto.randomUUID(),
            qr: ticket.qrSecret,
            scannedAt: new Date().toISOString(),
            direction: "IN",
            offline: false,
          },
        ],
      },
      undefined,
      { Authorization: `Device ${paired.credential}` },
    );
    people.push({ ...who, token: session.token });
  }

  // The walk was two days ago: the reviews open when the date has ended.
  db.exec(
    `update events.occurrences set starts_at = now() - interval '2 days 3 hours', ends_at = now() - interval '2 days', doors_open_at = null where id = '${event.occurrenceId}'`,
  );

  const base = `/v1/orgs/${event.orgId}/event-reviews`;
  for (const who of people) {
    const review = await api(
      "POST",
      `/v1/me/events/${event.eventId}/review`,
      { rating: who.rating, language: who.language, ...(who.body ? { body: who.body } : {}) },
      who.token,
    );
    if (who.reply)
      await api("PUT", `${base}/${review.id}/response`, { body: who.reply }, organizer.token);
    if (who.report) await api("POST", `${base}/${review.id}/report`, who.report, organizer.token);
    who.reviewId = review.id;
  }
  // Staff took one down: a second review the staff decided about (it only shows as "taken down" to the organizer).
  const taken = people.find((p) => p.rating === 3);
  if (staff && taken)
    await api(
      "POST",
      `/v1/admin/reviews/${taken.reviewId}/decision`,
      { decision: "HIDE", reason: "Demo: the author was not at this event." },
      staff,
    );
  console.log(
    "event reviews",
    event.title,
    `/e/${event.orgSlug}/${event.eventSlug}`,
    `(${people.length} reviews: 2 answered, 1 reported${staff ? ", 1 taken down" : ""})`,
  );
  return event;
}

// Run on its own, for a stack that was seeded before: signs in as the Habesha Braids owner (it asks for a code).
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  assertSafeTarget();
  const owner = await signIn("MOBILE_APP", "+251911000101");
  const me = await api("GET", "/v1/me", undefined, owner.token);
  const org = me.memberships[0];
  const places = await api("GET", `/v1/orgs/${org.orgId}/locations`, undefined, owner.token);
  await seedEventReviews(
    {
      orgId: org.orgId,
      orgSlug: org.orgSlug,
      locationId: places.items[0].id,
      token: owner.token,
    },
    await staffToken(),
  );
  console.log("API", config.api);
}
