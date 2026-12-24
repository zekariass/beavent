"use server";

import { statusText } from "@/lib/ops/format";
import { adminT } from "@/lib/ops/language";
import { problemMessage, staffApi } from "@/lib/ops/session";

export interface ReviewState {
  error?: string;
  done?: string;
}

/** Hide a review, put it back, or dismiss the reports on it; the reason is recorded. */
export async function decide(
  reviewId: string,
  _: ReviewState,
  form: FormData,
): Promise<ReviewState> {
  const admin = await adminT();
  const { t } = admin;
  const decision = String(form.get("decision") ?? "") as "HIDE" | "RESTORE" | "DISMISS";
  const reason = String(form.get("reason") ?? "").trim();
  if (reason.length < 5) return { error: t("admin.err.reasonShort") };
  const { data, error } = await (
    await staffApi()
  ).POST("/v1/admin/reviews/{reviewId}/decision", {
    params: { path: { reviewId } },
    body: { decision, reason },
  });
  if (!data) return { error: problemMessage(error, admin, t("admin.err.decisionNotSaved")) };
  // No refresh: the confirmation stays until the next load.
  return { done: t("admin.savedStatus", { status: statusText(t, data.status) }) };
}
