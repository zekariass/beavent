"use server";

import type { Schemas } from "@beavent/api-client";
import { portalApi, problemText } from "@/lib/business/session";

export type RefundOutcome =
  { ok: true; result: Schemas["RefundResult"] } | { ok: false; message: string };

export interface RefundInput {
  lines: { lineId: string; quantity: number; restock: boolean }[] | null;
  amountMinor: number | null;
  reason: "CUSTOMER_REQUEST" | "GOODWILL" | "ORDER_ADJUSTMENT";
  note: string;
  destination: "ORIGINAL" | "CREDIT";
  key: string;
}

/** Gives money back for a sale: chosen items or an amount; each payment gives back its part. */
export async function refundOrder(
  language: string,
  orgId: string,
  orderId: string,
  input: RefundInput,
): Promise<RefundOutcome> {
  const { data, error } = await (
    await portalApi(language)
  ).POST("/v1/orgs/{orgId}/orders/{orderId}/refunds", {
    params: { path: { orgId, orderId } },
    body: {
      ...(input.lines ? { lines: input.lines } : {}),
      ...(input.amountMinor ? { amountMinor: input.amountMinor } : {}),
      reason: input.reason,
      note: input.note,
      destination: input.destination,
      key: input.key,
    },
  });
  if (!data) return { ok: false, message: problemText(error) };
  return { ok: true, result: data };
}
