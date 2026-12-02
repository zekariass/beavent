// Server-only: the key to a guest's ticket order lives in an httpOnly cookie, one per order, never in a URL or in
// script-readable storage. It opens `GET /v1/public/event-orders/{id}` (`X-Order-Key`) until the order is claimed.
import { cookies } from "next/headers";

const PREFIX = "bv_eo_";
const THIRTY_DAYS = 60 * 60 * 24 * 30;

const nameOf = (orderId: string) => `${PREFIX}${orderId.replaceAll("-", "")}`;

const dashed = (hex: string) =>
  `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;

/** Keeps the key of a guest order on this browser. */
export async function rememberGuestKey(orderId: string, key: string) {
  (await cookies()).set(nameOf(orderId), key, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: THIRTY_DAYS,
  });
}

export async function guestKeyOf(orderId: string): Promise<string | null> {
  return (await cookies()).get(nameOf(orderId))?.value ?? null;
}

/** The guest orders this browser holds a key for. */
export async function guestOrderIds(): Promise<string[]> {
  return (await cookies())
    .getAll()
    .filter((c) => c.name.startsWith(PREFIX) && c.name.length === PREFIX.length + 32)
    .map((c) => dashed(c.name.slice(PREFIX.length)));
}

/** Lets go of keys (the orders were claimed, or the keys stopped working). */
export async function forgetGuestKeys(orderIds: string[]) {
  const jar = await cookies();
  for (const id of orderIds) jar.delete(nameOf(id));
}
