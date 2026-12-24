"use server";

import { revalidatePath } from "next/cache";
import { problemMessage } from "@/lib/business/session";
import { actingClient, stepUpNeeded, type StepUpProof } from "@/lib/business/step-up";

export type DecisionOutcome = { ok: true } | { ok: false; message: string; stepUp?: boolean };

/**
 * Answers a customer's request for a refund: approve (all or less) or decline with a note the customer is told.
 * Approving a large amount needs a fresh one-time code: the first try answers `stepUp`, then it is sent again with it.
 */
export async function decideRefundRequest(
  language: string,
  orgId: string,
  requestId: string,
  decision: "APPROVE" | "DECLINE",
  amountMinor: number | null,
  note: string,
  proof?: StepUpProof,
): Promise<DecisionOutcome> {
  const acting = await actingClient(language, proof);
  if ("error" in acting) return { ok: false, message: acting.error, stepUp: true };
  const { response, error } = await acting.api.POST(
    "/v1/orgs/{orgId}/refund-requests/{requestId}/decision",
    {
      params: { path: { orgId, requestId } },
      body: {
        decision,
        ...(amountMinor ? { amountMinor } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      },
    },
  );
  if (!response.ok) {
    if (stepUpNeeded(error)) return { ok: false, message: "", stepUp: true };
    return { ok: false, message: problemMessage(error, language) };
  }
  revalidatePath(`/${language}/business/o/${orgId}`, "layout");
  return { ok: true };
}
