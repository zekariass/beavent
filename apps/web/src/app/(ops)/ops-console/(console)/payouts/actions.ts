"use server";

import { revalidatePath } from "next/cache";
import { OPS_INTERNAL } from "@/lib/admin-path";
import { statusText } from "@/lib/ops/format";
import { adminT } from "@/lib/ops/language";
import { problemMessage, staffApi } from "@/lib/ops/session";

export interface PayoutState {
  error?: string;
  done?: string;
}

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

export async function decidePayout(
  payoutId: string,
  _: PayoutState,
  form: FormData,
): Promise<PayoutState> {
  const admin = await adminT();
  const { t } = admin;
  const reason = text(form, "reason");
  if (reason.length < 5) return { error: t("admin.err.reasonShort") };
  const { data, error } = await (
    await staffApi({ stepUp: true })
  ).POST("/v1/admin/payouts/{payoutId}/decision", {
    params: { path: { payoutId } },
    body: { decision: text(form, "decision") === "REJECT" ? "REJECT" : "APPROVE", reason },
  });
  if (!data) return { error: problemMessage(error, admin, t("admin.err.decisionNotSaved")) };
  revalidatePath(`${OPS_INTERNAL}/payouts`);
  return { done: t("admin.savedStatus", { status: statusText(t, data.status) }) };
}

export async function settlePayout(
  payoutId: string,
  _: PayoutState,
  form: FormData,
): Promise<PayoutState> {
  const admin = await adminT();
  const { t } = admin;
  const outcome = text(form, "outcome") as "PAID" | "FAILED" | "RETURNED";
  const reference = text(form, "reference");
  const reason = text(form, "reason");
  if (outcome === "PAID" && !reference) return { error: t("admin.payouts.needRef") };
  if (outcome !== "PAID" && reason.length < 5) return { error: t("admin.payouts.needReason") };
  const { data, error } = await (
    await staffApi({ stepUp: true })
  ).POST("/v1/admin/payouts/{payoutId}/settlement", {
    params: { path: { payoutId } },
    body: { outcome, reference: reference || undefined, reason: reason || undefined },
  });
  if (!data) return { error: problemMessage(error, admin, t("admin.err.notSaved")) };
  revalidatePath(`${OPS_INTERNAL}/payouts`);
  return { done: t("admin.savedStatus", { status: statusText(t, data.status) }) };
}
