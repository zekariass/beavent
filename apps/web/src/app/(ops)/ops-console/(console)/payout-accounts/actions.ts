"use server";

import { revalidatePath } from "next/cache";
import { OPS_INTERNAL } from "@/lib/admin-path";
import { statusText } from "@/lib/ops/format";
import { adminT } from "@/lib/ops/language";
import { problemMessage, staffApi } from "@/lib/ops/session";

export interface ReviewState {
  error?: string;
  done?: string;
  /** The full number, shown once to the reviewer after a reveal. */
  accountNumber?: string;
}

const reasonOf = (form: FormData) => String(form.get("reason") ?? "").trim();

export async function reveal(
  accountId: string,
  _: ReviewState,
  form: FormData,
): Promise<ReviewState> {
  const admin = await adminT();
  const { t } = admin;
  const reason = reasonOf(form);
  if (reason.length < 5) return { error: t("admin.err.reasonShort") };
  const { data, error } = await (
    await staffApi({ stepUp: true })
  ).POST("/v1/admin/payout-accounts/{accountId}/reveal", {
    params: { path: { accountId } },
    body: { reason },
  });
  if (!data) return { error: problemMessage(error, admin, t("admin.pa.revealFailed")) };
  return { accountNumber: data.accountNumber };
}

export async function decide(
  accountId: string,
  _: ReviewState,
  form: FormData,
): Promise<ReviewState> {
  const admin = await adminT();
  const { t } = admin;
  const decision = String(form.get("decision") ?? "") as "APPROVE" | "REJECT";
  const reason = reasonOf(form);
  if (reason.length < 5) return { error: t("admin.err.reasonShort") };
  const { data, error } = await (
    await staffApi({ stepUp: true })
  ).POST("/v1/admin/payout-accounts/{accountId}/decision", {
    params: { path: { accountId } },
    body: { decision, reason },
  });
  if (!data) return { error: problemMessage(error, admin, t("admin.err.decisionNotSaved")) };
  revalidatePath(`${OPS_INTERNAL}/payout-accounts`);
  return { done: t("admin.savedStatus", { status: statusText(t, data.status) }) };
}
