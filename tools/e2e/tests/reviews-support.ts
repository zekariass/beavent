import { seedPublishedEvent, signUp, ticketsOf, type SeededEvent } from "./events-support.ts";
import { api, bookAsCustomer, firstFreeStart, sql } from "./seed.ts";

const API = process.env.API_URL ?? "http://localhost:8080";

export interface ReviewedBusiness {
  event: SeededEvent;
  /** The business's own sign-in phone (its owner). */
  phone: string;
  orgId: string;
  eventId: string;
}

/**
 * A business with reviews to look at, built through the real API: two reviews of a place (completed visits, one answered)
 * and, for its event "walk" (a free event whose date has ended), three event reviews from people admitted at a paired door
 * device (one answered, one reported). The event's date is moved into the past with SQL, as the API only schedules ahead.
 */
export async function seedReviewedBusiness(name: string): Promise<ReviewedBusiness> {
  const event = await seedPublishedEvent(name, [
    { name: "Entry", pricing: "FREE", quantity: 40, maxPerOrder: 2 },
  ]);
  const salon = event.salon;
  const org = `/v1/orgs/${salon.orgId}`;
  // A business that does both says so: the Reviews screens then have the Places and Events switch.
  await api(
    "PUT",
    `${org}/capabilities`,
    { capabilities: ["APPOINTMENTS", "EVENTS"] },
    salon.token,
  );

  // Reviews of the place: a visit that was completed, then reviewed by its customer.
  const from = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  const to = new Date(Date.now() + 8 * 86_400_000).toISOString().slice(0, 10);
  const placeReviews: string[] = [];
  for (const [rating, body] of [
    [5, "Hana did my braids in two hours and they held for weeks."],
    [3, "Good work, but I waited twenty minutes past my time."],
  ] as const) {
    const start = await firstFreeStart(salon, from, to, placeReviews.length > 0);
    const booked = await bookAsCustomer(salon, start, placeReviews.length > 0 ? "Abel" : "Meron");
    for (const status of ["ARRIVED", "IN_PROGRESS", "COMPLETED"])
      await api("POST", `${org}/appointments/${booked.id}/status`, { status }, salon.token);
    const written = await api(
      "POST",
      `/v1/me/appointments/${booked.id}/review`,
      { rating, body },
      booked.token,
    );
    placeReviews.push(written.id as string);
  }
  await api(
    "PUT",
    `${org}/reviews/${placeReviews[0]}/response`,
    { body: "Thank you, Meron. See you at the next refresh." },
    salon.token,
  );

  // The event: its date open now, a door device at the gate, three people admitted.
  const listed = await ticketsOf(event);
  const occurrenceId = listed.occurrenceId as string;
  sql(
    `update events.occurrences set starts_at = now() - interval '1 hour', ends_at = now() + interval '3 hours' where id = '${occurrenceId}'`,
  );
  const registered = await api(
    "POST",
    `${org}/events/${event.eventId}/devices`,
    { name: "Gate", offlineEnabled: true },
    salon.token,
  );
  const paired = await api("POST", "/v1/door/pair", {
    code: registered.pairingCode,
    installationId: `visual-gate-${event.eventId}`.slice(0, 40).padEnd(12, "0"),
    platform: "ANDROID",
    appVersion: "visual",
    gateName: "Main gate",
  });
  const people: {
    token: string;
    rating: number;
    body?: string;
    reply?: string;
    report?: boolean;
  }[] = [];
  for (const who of [
    {
      rating: 5,
      body: "Easy to follow, and our guide knew every corner of the old city.",
      reply: "Thank you. The rooftop coffee stays in the walk.",
    },
    { rating: 4, body: "ጥሩ ጉዞ ነበር። መነሻውን ቦታ ለማግኘት ግን ትንሽ ተቸግረን ነበር።" },
    { rating: 1, body: "The organizer is a thief and everyone knows it.", report: true },
  ]) {
    const person = await signUp();
    const order = await api(
      "POST",
      "/v1/me/event-orders",
      {
        organizerSlug: salon.orgSlug,
        eventSlug: event.slug,
        occurrenceId,
        items: [{ ticketTypeId: event.types.Entry, quantity: 1 }],
      },
      person.token,
    );
    const mine = await api("GET", `/v1/me/tickets?orderId=${order.id}`, undefined, person.token);
    const ticket = await api("GET", `/v1/me/tickets/${mine.items[0].id}`, undefined, person.token);
    const scan = await fetch(`${API}/v1/door/scans`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Device ${paired.credential}` },
      body: JSON.stringify({
        scans: [
          {
            clientScanId: crypto.randomUUID(),
            qr: ticket.qrSecret,
            scannedAt: new Date().toISOString(),
            direction: "IN",
            offline: false,
          },
        ],
      }),
    });
    if (!scan.ok) throw new Error(`door scan: ${scan.status} ${await scan.text()}`);
    people.push({ token: person.token, ...who });
  }
  // The walk was two days ago: reviews open once the date has ended.
  sql(
    `update events.occurrences set starts_at = now() - interval '2 days 3 hours', ends_at = now() - interval '2 days' where id = '${occurrenceId}'`,
  );
  for (const who of people) {
    const review = await api(
      "POST",
      `/v1/me/events/${event.eventId}/review`,
      {
        rating: who.rating,
        language: who.body?.match(/[\u1200-\u137f]/) ? "am" : "en",
        body: who.body,
      },
      who.token,
    );
    const base = `${org}/event-reviews/${review.id}`;
    if (who.reply) await api("PUT", `${base}/response`, { body: who.reply }, salon.token);
    if (who.report)
      await api(
        "POST",
        `${base}/report`,
        { reason: "HARASSMENT", details: "Attacks a person; says nothing about the walk." },
        salon.token,
      );
  }
  return { event, phone: salon.phone, orgId: salon.orgId, eventId: event.eventId };
}
