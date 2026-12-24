"use server";

import { revalidatePath } from "next/cache";
import { OPS_INTERNAL } from "@/lib/admin-path";
import { adminT } from "@/lib/ops/language";
import { problemMessage, staffApi } from "@/lib/ops/session";

export interface CapabilityState {
  error?: string;
  done?: string;
}

/** Changes what the organization does on Beavent (step-up, audited with the reason). */
export async function changeCapabilities(
  orgId: string,
  _: CapabilityState,
  form: FormData,
): Promise<CapabilityState> {
  const admin = await adminT();
  const { t } = admin;
  const capabilities = form.getAll("capability").map(String);
  if (capabilities.length === 0) return { error: t("admin.org.cap.needOne") };
  const reason = String(form.get("reason") ?? "").trim();
  if (reason.length < 5) return { error: t("admin.org.cap.needReason") };
  const { data, error } = await (
    await staffApi({ stepUp: true })
  ).PUT("/v1/admin/orgs/{orgId}/capabilities", {
    params: { path: { orgId } },
    body: { capabilities, reason },
  });
  if (!data) return { error: problemMessage(error, admin, t("admin.err.notSaved")) };
  revalidatePath(`${OPS_INTERNAL}/organizations/${orgId}`);
  return { done: t("admin.org.cap.saved") };
}
