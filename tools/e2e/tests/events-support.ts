import { execSync } from "node:child_process";
import { api, readyForPayments, seedSalon, sql, type SeededSalon } from "./seed.ts";
import { codeCount, codeFor, newPhone } from "./support.ts";

export const WEB = process.env.WEB_URL ?? "http://localhost:3000";

/**
 * A moderator (a new account given the role in the database): the first event of an organizer waits for staff review.
 * Asking for a code twice for one number needs 30 seconds between them, so this takes half a minute; keep the token.
 */
let moderator: Promise<string> | undefined;
export function moderatorToken(): Promise<string> {
  moderator ??= (async () => {
    const phone = newPhone();
    const first = await api("POST", "/v1/auth/otp/request", {
      phone,
      purpose: "SIGN_IN",
      clientApp: "MOBILE_APP",
      channel: "SMS",
    });
    await api("POST", "/v1/auth/otp/verify", {
      challengeId: first.challengeId,
      code: await codeFor(phone),
    });
    execSync(`db/scripts/grant-staff-role.sh ${phone} MODERATOR ET`, {
      cwd: "../..",
      stdio: "ignore",
      env: {
        ...process.env,
        PGHOST: process.env.PGHOST ?? "localhost",
        PGPORT: process.env.PGPORT ?? "5433",
        PGUSER: process.env.PGUSER ?? "beavent",
        PGDATABASE: process.env.POSTGRES_DB ?? process.env.PGDATABASE ?? "beavent",
        PGPASSWORD: process.env.PGPASSWORD ?? "beavent",
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 31_000));
    const second = await api("POST", "/v1/auth/otp/request", {
      phone,
      purpose: "SIGN_IN",
      clientApp: "ADMIN_CONSOLE",
      channel: "SMS",
    });
    const { accessToken } = await api("POST", "/v1/auth/otp/verify", {
      challengeId: second.challengeId,
      code: await codeFor(phone, 1),
    });
    return accessToken as string;
  })();
  return moderator;
}

export interface SeededEvent {
  salon: SeededSalon;
  eventId: string;
  slug: string;
  title: string;
  /** Ticket type ids by name. */
  types: Record<string, string>;
  /** `/en/e/<organizer>/<event>` */
  path: (language?: string) => string;
}

/**
 * A published event of a new organizer, seven weeks ahead, in Addis Ababa. Ticket types as asked (each `quantity` per
 * date); paid ones need the organizer to be ready for online payments.
 */
export async function seedPublishedEvent(
  name: string,
  tickets: {
    name: string;
    pricing?: "PAID" | "FREE" | "DONATION" | "PAY_WHAT_YOU_WANT";
    priceMinor?: number;
    minPriceMinor?: number;
    quantity?: number;
    maxPerOrder?: number;
    salesStartAt?: string;
    phases?: object[];
    /** How many people one ticket admits (a table for 8). */
    admissions?: number;
    /** Hidden types are unlocked with an access code (plan 6.4). */
    visibility?: "VISIBLE" | "HIDDEN" | "HIDDEN_WHEN_UNAVAILABLE";
    /** The buyer names the person each ticket is for. */
    attendeeDetails?: boolean;
  }[],
  /** A service fee on tickets, paid by the buyer, in basis points (the price then shows "includes … fee"). */
  options: { buyerFeeBps?: number } = {},
): Promise<SeededEvent> {
  const salon = await seedSalon(`${name} ${Date.now().toString(36)}`);
  if (tickets.some((x) => (x.pricing ?? "PAID") !== "FREE")) readyForPayments(salon);
  if (options.buyerFeeBps) {
    sql(
      `insert into billing.fee_rules (market_id, org_id, fee_code, payer, applies_to, percent_bps, currency_code, valid_during) ` +
        `values ((select id from ref.markets where code = 'ET'), '${salon.orgId}', 'TICKET_SERVICE_FEE', 'BUYER', array['TICKET'], ${options.buyerFeeBps}, 'ETB', tstzrange('2026-01-01', null))`,
    );
  }
  const base = `/v1/orgs/${salon.orgId}/events`;
  const title = `${name} ${Date.now().toString(36)}`;
  const event = await api(
    "POST",
    base,
    { title, category: "MUSIC", kind: "SINGLE", sourceLanguage: "en" },
    salon.token,
  );
  await api(
    "PUT",
    `${base}/${event.id}/translations/en`,
    { title, summary: "An evening of live music.", description: "Doors at six." },
    salon.token,
  );
  await api(
    "PUT",
    `${base}/${event.id}/translations/am`,
    { title: "የሙዚቃ ምሽት", summary: "የቀጥታ ሙዚቃ ምሽት።" },
    salon.token,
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
    salon.token,
  );
  await api("PUT", `${base}/${event.id}/venue`, { locationId: salon.locationId }, salon.token);
  const types: Record<string, string> = {};
  for (const x of tickets) {
    const made = await api(
      "POST",
      `${base}/${event.id}/ticket-types`,
      {
        name: { en: x.name },
        pricing: x.pricing ?? "PAID",
        priceMinor: x.pricing === "FREE" ? 0 : (x.priceMinor ?? 50_000),
        ...(x.minPriceMinor !== undefined ? { minPriceMinor: x.minPriceMinor } : {}),
        quantity: x.quantity ?? 100,
        ...(x.maxPerOrder ? { maxPerOrder: x.maxPerOrder } : {}),
        ...(x.salesStartAt ? { salesStartAt: x.salesStartAt } : {}),
        ...(x.phases ? { phases: x.phases } : {}),
        ...(x.admissions ? { admissionsPerUnit: x.admissions } : {}),
        ...(x.visibility ? { visibility: x.visibility } : {}),
        ...(x.attendeeDetails ? { requiresAttendeeDetails: true } : {}),
      },
      salon.token,
    );
    types[x.name] = made.id;
  }
  await api("POST", `${base}/${event.id}/submit`, {}, salon.token);
  await api(
    "POST",
    `/v1/admin/events/${event.id}/decision`,
    { decision: "APPROVE", reason: "Clear and complete." },
    await moderatorToken(),
  );
  return {
    salon,
    eventId: event.id,
    slug: event.slug,
    title,
    types,
    path: (language = "en") => `/${language}/e/${salon.orgSlug}/${event.slug}`,
  };
}

/** The tickets of the event's next date as the API lists them (to find its date's id). */
export async function ticketsOf(event: SeededEvent) {
  return api("GET", `/v1/public/events/${event.salon.orgSlug}/${event.slug}/tickets`);
}

/** A signed-in person on the API (phone, token). */
export async function signUp(): Promise<{ phone: string; token: string }> {
  const phone = newPhone();
  const challenge = await api("POST", "/v1/auth/otp/request", {
    phone,
    purpose: "SIGN_IN",
    clientApp: "WEB_MARKETPLACE",
    channel: "SMS",
  });
  const session = await api("POST", "/v1/auth/otp/verify", {
    challengeId: challenge.challengeId,
    code: await codeFor(phone),
  });
  await api("PATCH", "/v1/me", { firstName: "Hana" }, session.accessToken);
  return { phone, token: session.accessToken };
}

/**
 * A guest order placed through the API (a code to a new number, then the order): the order and its key, which a test
 * can put in the browser's cookie (`bv_eo_<id without dashes>`) to open the order page as that guest.
 */
export async function guestOrderViaApi(
  event: SeededEvent,
  items: { ticketTypeId: string; quantity: number }[],
  name = "Meron Tesfaye",
  /** What the order says besides the tickets: add-ons, the people's names, answers, an access code (plan 6.4). */
  more: {
    extras?: { extraId: string; quantity: number }[];
    holders?: { ticketTypeId: string; unit: number; name: string }[];
    answers?: object[];
    accessCode?: string;
  } = {},
): Promise<{ id: string; key: string; cookie: string; phone: string }> {
  const phone = newPhone();
  const seen = codeCount(phone);
  const challenge = await api("POST", "/v1/auth/otp/request", {
    phone,
    purpose: "GUEST_CHECKOUT",
    clientApp: "WEB_MARKETPLACE",
    channel: "SMS",
  });
  const listed = await ticketsOf(event);
  const placed = await api(
    "POST",
    `/v1/public/events/${event.salon.orgSlug}/${event.slug}/guest-orders`,
    {
      name,
      challengeId: challenge.challengeId,
      code: await codeFor(phone, seen),
      occurrenceId: listed.occurrenceId,
      items,
      ...more,
    },
  );
  return {
    id: placed.order.id,
    key: placed.accessKey,
    cookie: `bv_eo_${String(placed.order.id).replaceAll("-", "")}`,
    phone,
  };
}
