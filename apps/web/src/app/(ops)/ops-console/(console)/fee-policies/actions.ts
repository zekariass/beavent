"use server";

import { revalidatePath } from "next/cache";
import { OPS_INTERNAL } from "@/lib/admin-path";
import { adminT } from "@/lib/ops/language";
import { problemMessage, staffApi } from "@/lib/ops/session";

export interface PolicyState {
  error?: string;
  done?: string;
}

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

export async function changePolicy(
  marketCode: string,
  cause: string,
  _: PolicyState,
  form: FormData,
): Promise<PolicyState> {
  const admin = await adminT();
  const { t } = admin;
  const percent = Number(text(form, "percent"));
  if (!Number.isInteger(percent) || percent < 0 || percent > 100) {
    return { error: t("admin.fee.badShare") };
  }
  const reason = text(form, "reason");
  if (reason.length < 5) return { error: t("admin.err.reasonShort") };
  const { data, error } = await (
    await staffApi({ stepUp: true })
  ).PUT("/v1/admin/fee-refund-policies/{marketCode}/{cause}", {
    params: {
      path: { marketCode, cause: cause as "GOODWILL" },
    },
    body: { returnedBps: percent * 100, reason },
  });
  if (!data) return { error: problemMessage(error, admin, t("admin.err.notSaved")) };
  revalidatePath(`${OPS_INTERNAL}/fee-policies`);
  return { done: t("admin.fee.saved") };
}
