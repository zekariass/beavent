import { api } from "./seed.ts";
import { signUp, ticketsOf, type SeededEvent } from "./events-support.ts";

const STUB = process.env.ARIFPAY_STUB_URL ?? "http://localhost:8091";

/** A signed-in buyer with a first name, as the attendee list shows it. */
export async function namedBuyer(firstName: string): Promise<{ phone: string; token: string }> {
  const buyer = await signUp();
  await api("PATCH", "/v1/me", { firstName }, buyer.token);
  return buyer;
}

/** An order of the event's next date (tickets by name), placed through the API. */
export async function placeOrder(
  event: SeededEvent,
  token: string,
  items: { name: string; quantity: number }[],
): Promise<{ id: string; status: string; totalMinor: number }> {
  const listed = await ticketsOf(event);
  return api(
    "POST",
    "/v1/me/event-orders",
    {
      organizerSlug: event.salon.orgSlug,
      eventSlug: event.slug,
      occurrenceId: listed.occurrenceId,
      items: items.map((x) => ({ ticketTypeId: event.types[x.name], quantity: x.quantity })),
    },
    token,
  );
}

/** Pays an order on ArifPay's stub the way the buyer's own page would, and waits for it to be confirmed. */
export async function payOrder(orderId: string, token: string): Promise<void> {
  const started = await api(
    "POST",
    `/v1/me/event-orders/${orderId}/payment`,
    { language: "en" },
    token,
  );
  const sessionId = new URL(started.redirectUrl).pathname.split("/").pop();
  const done = await fetch(`${STUB}/__stub/sessions/${sessionId}/complete`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status: "SUCCESS", notify: false }),
  });
  if (!done.ok) throw new Error(`the stub did not complete the session: ${done.status}`);
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const order = await api(
      "POST",
      `/v1/me/event-orders/${orderId}/payment/check`,
      undefined,
      token,
    );
    if (order.status === "CONFIRMED") return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`order ${orderId} was not confirmed`);
}
