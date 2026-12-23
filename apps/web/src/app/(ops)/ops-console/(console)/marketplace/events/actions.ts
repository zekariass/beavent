"use server";

import { adminT } from "@/lib/ops/language";
import { problemText, staffApi } from "@/lib/ops/session";

export interface EventDecisionState {
  error?: string;
  done?: string;
}

/** Approves an event (it goes live or onto the calendar) or sends it back to the organizer; the reason is audited. */
export async function decideEvent(
  eventId: string,
  _: EventDecisionState,
  form: FormData,
): Promise<EventDecisionState> {
  const { t } = await adminT();
  const decision = String(form.get("decision") ?? "") as "APPROVE" | "REJECT";
  const reason = String(form.get("reason") ?? "").trim();
  if (reason.length < 5) return { error: t("admin.err.reasonShort") };
  const { data, error } = await (
    await staffApi()
  ).POST("/v1/admin/events/{eventId}/decision", {
    params: { path: { eventId } },
    body: { decision, reason },
  });
  if (!data) return { error: problemText(error, t("admin.err.notSaved")) };
  // No refresh: the event leaves this queue with the decision, and the confirmation stays until the next load.
  return {
    done: t(decision === "APPROVE" ? "admin.events.saved.APPROVE" : "admin.events.saved.REJECT"),
  };
}
