"use server";

import { revalidatePath } from "next/cache";
import { OPS_INTERNAL } from "@/lib/admin-path";
import { statusText } from "@/lib/ops/format";
import { adminT } from "@/lib/ops/language";
import { problemMessage, staffApi } from "@/lib/ops/session";

export interface RefundState {
  error?: string;
  done?: string;
}

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

export async function approveRefund(
  refundId: string,
  _: RefundState,
  form: FormData,
): Promise<RefundState> {
  const admin = await adminT();
  const { t } = admin;
  const note = text(form, "note");
  const { data, error } = await (
    await staffApi({ stepUp: true })
  ).POST("/v1/admin/refunds/{refundId}/approval", {
    params: { path: { refundId } },
    body: { note: note || undefined },
  });
  if (!data) return { error: problemMessage(error, admin, t("admin.refunds.notApproved")) };
  revalidatePath(`${OPS_INTERNAL}/refunds`);
  return { done: t("admin.savedStatus", { status: statusText(t, data.status) }) };
}

export async function payRefund(
  refundId: string,
  _: RefundState,
  form: FormData,
): Promise<RefundState> {
  const admin = await adminT();
  const { t } = admin;
  const reference = text(form, "reference");
  if (!reference) return { error: t("admin.refunds.needRef") };
  const note = text(form, "note");
  const { data, error } = await (
    await staffApi({ stepUp: true })
  ).POST("/v1/admin/refunds/{refundId}/payment", {
    params: { path: { refundId } },
    body: { reference, note: note || undefined },
  });
  if (!data) return { error: problemMessage(error, admin, t("admin.err.notSaved")) };
  revalidatePath(`${OPS_INTERNAL}/refunds`);
  return { done: t("admin.savedStatus", { status: statusText(t, data.status) }) };
}
