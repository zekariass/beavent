"use server";

import { revalidatePath } from "next/cache";
import { OPS_INTERNAL } from "@/lib/admin-path";
import { adminT } from "@/lib/ops/language";
import { problemMessage, staffApi } from "@/lib/ops/session";

export interface FlagState {
  error?: string;
  saved?: boolean;
}

export async function setFlag(
  code: string,
  enabled: boolean,
  _: FlagState,
  form: FormData,
): Promise<FlagState> {
  const admin = await adminT();
  const { t } = admin;
  const reason = String(form.get("reason") ?? "").trim();
  if (reason.length < 5) return { error: t("admin.flags.reasonShort") };
  const { data, error } = await (
    await staffApi({ stepUp: true })
  ).PUT("/v1/admin/feature-flags/{code}", {
    params: { path: { code } },
    body: { defaultEnabled: enabled, reason },
  });
  if (!data) return { error: problemMessage(error, admin, t("admin.flags.notSaved")) };
  revalidatePath(`${OPS_INTERNAL}/flags`);
  return { saved: true };
}
