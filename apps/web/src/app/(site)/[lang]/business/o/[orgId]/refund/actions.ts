"use server";

import type { Schemas } from "@beavent/api-client";
import { problemMessage } from "@/lib/business/session";
import { actingClient, stepUpNeeded, type StepUpProof } from "@/lib/business/step-up";

/** `stepUp`: the API wants a fresh one-time code before it gives this much back (or the code just typed was refused). */
export type RefundOutcome =
  { ok: true; result: Schemas["RefundResult"] } | { ok: false; message: string; stepUp?: boolean };

export interface RefundInput {
  lines: { lineId: string; quantity: number; restock: boolean }[] | null;
  amountMinor: number | null;
  reason: "CUSTOMER_REQUEST" | "GOODWILL" | "ORDER_ADJUSTMENT";
  note: string;
  destination: "ORIGINAL" | "CREDIT";
  key: string;
}

/**
 * Gives money back for a sale: chosen items or an amount; each payment gives back its part. A large refund needs a fresh
 * one-time code: the first try answers `stepUp`, and the same request (same key) is sent again with the code.
 */
export async function refundOrder(
  language: string,
  orgId: string,
  orderId: string,
  input: RefundInput,
  proof?: StepUpProof,
): Promise<RefundOutcome> {
  const acting = await actingClient(language, proof);
  if ("error" in acting) return { ok: false, message: acting.error, stepUp: true };
  const { data, error } = await acting.api.POST("/v1/orgs/{orgId}/orders/{orderId}/refunds", {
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
  if (!data) {
    if (stepUpNeeded(error)) return { ok: false, message: "", stepUp: true };
    return { ok: false, message: problemMessage(error, language) };
  }
  return { ok: true, result: data };
}
