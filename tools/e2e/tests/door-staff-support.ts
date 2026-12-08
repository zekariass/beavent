// Door staff for the business app's journeys: a person who joins a business with the no-permission `EVENT_STAFF` role
// and is given one event with a door role (plan 7.1), signed in as the app signs people in.
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { api, stepUpToken, type SeededSalon } from "./seed.ts";
import { person, type Person } from "./wallet-support.ts";

/** The invitation token the `log` SMS provider wrote for this phone number. */
async function invitationToken(phone: string): Promise<string> {
  const pattern = new RegExp(
    `to ${phone.replace(/[+.]/g, "\\$&")}\\] .*?token=([A-Za-z0-9_-]+)`,
    "g",
  );
  // The text goes out a moment after the invitation is made.
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const found = [...readFileSync(process.env.API_LOG ?? "", "utf8").matchAll(pattern)];
    if (found.length > 0) return found.at(-1)![1]!;
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`no invitation for ${phone}`);
}

/** A new person who joined `salon` with the system role `roleCode` (their own access and refresh tokens). */
export async function joinAs(
  salon: SeededSalon,
  name: string,
  roleCode: string,
): Promise<Person & { memberId: string }> {
  const who = await person(name);
  const roles = await api("GET", `/v1/orgs/${salon.orgId}/roles`, undefined, salon.token);
  const role = roles.items.find((r: { code: string }) => r.code === roleCode);
  const sensitive = !["RECEPTIONIST", "PROFESSIONAL", "CASHIER"].includes(roleCode);
  const inviter = sensitive ? await stepUpToken(salon.phone, salon.token) : salon.token;
  await api(
    "POST",
    `/v1/orgs/${salon.orgId}/invitations`,
    { phone: who.phone, roleId: role.id },
    inviter,
  );
  await api(
    "POST",
    "/v1/invitations/accept",
    { token: await invitationToken(who.phone) },
    who.access,
  );
  const members = await api("GET", `/v1/orgs/${salon.orgId}/members`, undefined, salon.token);
  const member = members.items.find((m: { phone?: string }) => m.phone === who.phone);
  return { ...who, memberId: member.id as string };
}

/** Gives the member a door role for the event (or one of its dates). */
export function assign(
  salon: SeededSalon,
  eventId: string,
  memberId: string,
  role: "CHECK_IN" | "BOX_OFFICE" | "EVENT_MANAGER",
  occurrenceId?: string,
) {
  return api(
    "POST",
    `/v1/orgs/${salon.orgId}/events/${eventId}/staff`,
    { memberId, role, ...(occurrenceId ? { occurrenceId } : {}) },
    salon.token,
  );
}

/** A device registered by the organizer and paired (the public pairing call), as a phone does it: its credential. */
async function pairedDevice(salon: SeededSalon, eventId: string, name: string): Promise<string> {
  const registered = await api(
    "POST",
    `/v1/orgs/${salon.orgId}/events/${eventId}/devices`,
    { name, offlineEnabled: true },
    salon.token,
  );
  const paired = await api("POST", "/v1/door/pair", {
    code: registered.pairingCode,
    installationId: `installation-${name}-${Date.now()}-${Math.random()}`,
    platform: "ANDROID",
  });
  return paired.credential as string;
}

/**
 * Two phones that were offline both let the same ticket in: the server records the second scan as a conflict (the person
 * stays inside once). `qr` is the ticket's QR text; each phone names the ticket by its hash, as offline phones do.
 */
export async function doubleEntry(salon: SeededSalon, eventId: string, qr: string): Promise<void> {
  const hash = createHash("sha256").update(qr).digest("hex");
  const left = await pairedDevice(salon, eventId, "Left door");
  const right = await pairedDevice(salon, eventId, "Right door");
  const scan = (minutesAgo: number) => ({
    scans: [
      {
        clientScanId: randomUUID(),
        credentialHash: hash,
        scannedAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
        direction: "IN",
        offline: true,
        deviceResult: "ADMITTED",
      },
    ],
  });
  for (const [credential, minutes] of [
    [left, 8],
    [right, 7],
  ] as const)
    await api("POST", "/v1/door/scans", scan(minutes), undefined, {
      Authorization: `Device ${credential}`,
    });
}
