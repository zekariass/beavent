"use server";

import { revalidatePath } from "next/cache";
import { portalApi, problemText } from "@/lib/business/session";

export type DecisionOutcome = { ok: true } | { ok: false; message: string };

/** Answers a customer's request for a refund: approve (all or less) or decline with a note the customer is told. */
export async function decideRefundRequest(
  language: string,
  orgId: string,
  requestId: string,
  decision: "APPROVE" | "DECLINE",
  amountMinor: number | null,
  note: string,
): Promise<DecisionOutcome> {
  const { response, error } = await (
    await portalApi(language)
  ).POST("/v1/orgs/{orgId}/refund-requests/{requestId}/decision", {
    params: { path: { orgId, requestId } },
    body: {
      decision,
      ...(amountMinor ? { amountMinor } : {}),
      ...(note.trim() ? { note: note.trim() } : {}),
    },
  });
  if (!response.ok) return { ok: false, message: problemText(error) };
  revalidatePath(`/${language}/business/o/${orgId}`, "layout");
  return { ok: true };
}
