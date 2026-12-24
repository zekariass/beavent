"use server";

import { revalidatePath } from "next/cache";
import { OPS_INTERNAL } from "@/lib/admin-path";
import { statusText } from "@/lib/ops/format";
import { adminT } from "@/lib/ops/language";
import { problemMessage, staffApi } from "@/lib/ops/session";

export interface ProviderState {
  error?: string;
  done?: string;
}

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

export async function goLive(_: ProviderState, form: FormData): Promise<ProviderState> {
  const admin = await adminT();
  const { t } = admin;
  const evidence = text(form, "evidence");
  if (evidence.length < 10) return { error: t("admin.provider.needEvidence") };
  const { data, error } = await (
    await staffApi({ stepUp: true })
  ).POST("/v1/admin/payment-provider/go-live", { body: { evidence } });
  if (!data) return { error: problemMessage(error, admin, t("admin.provider.notLive")) };
  revalidatePath(`${OPS_INTERNAL}/provider`);
  return { done: t("admin.provider.isStatus", { status: statusText(t, data.status) }) };
}

export async function suspend(_: ProviderState, form: FormData): Promise<ProviderState> {
  const admin = await adminT();
  const { t } = admin;
  const reason = text(form, "reason");
  if (reason.length < 3) return { error: t("admin.provider.sayWhy") };
  const { data, error } = await (
    await staffApi({ stepUp: true })
  ).POST("/v1/admin/payment-provider/suspension", { body: { reason } });
  if (!data) return { error: problemMessage(error, admin, t("admin.provider.notSuspended")) };
  revalidatePath(`${OPS_INTERNAL}/provider`);
  return { done: t("admin.provider.isStatus", { status: statusText(t, data.status) }) };
}
