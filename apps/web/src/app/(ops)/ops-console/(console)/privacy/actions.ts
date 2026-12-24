"use server";

import type { ActionState } from "@/components/ops/ActionDialog";
import { adminT } from "@/lib/ops/language";
import { problemMessage, staffApi } from "@/lib/ops/session";

/** Queues a failed download or deletion again. Needs `admin.users.manage`; the reason is audited. */
export async function retryRequest(
  requestId: string,
  _: ActionState,
  form: FormData,
): Promise<ActionState> {
  const admin = await adminT();
  const { t } = admin;
  const reason = String(form.get("reason") ?? "").trim();
  if (reason.length < 5) return { error: t("admin.err.reasonShort") };
  const { response, error } = await (
    await staffApi()
  ).POST("/v1/admin/privacy-requests/{requestId}/retry", {
    params: { path: { requestId } },
    body: { reason },
  });
  if (!response.ok) return { error: problemMessage(error, admin, t("admin.privacy.error")) };
  return { done: "retried" };
}
