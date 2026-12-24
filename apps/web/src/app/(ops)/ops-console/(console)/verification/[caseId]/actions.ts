"use server";

import { revalidatePath } from "next/cache";
import { statusText } from "@/lib/ops/format";
import { adminT } from "@/lib/ops/language";
import { problemMessage, staffApi } from "@/lib/ops/session";
import { OPS_INTERNAL } from "@/lib/admin-path";

export interface DecisionState {
  error?: string;
  done?: string;
}

export async function decide(
  caseId: string,
  _: DecisionState,
  form: FormData,
): Promise<DecisionState> {
  const admin = await adminT();
  const { t } = admin;
  const decision = String(form.get("decision") ?? "") as "APPROVE" | "REJECT" | "REQUEST_INFO";
  const reason = String(form.get("reason") ?? "").trim();
  if (reason.length < 5) return { error: t("admin.err.reasonShort") };
  const { data, error } = await (
    await staffApi({ stepUp: true })
  ).POST("/v1/admin/verification-cases/{caseId}/decision", {
    params: { path: { caseId } },
    body: { decision, reason },
  });
  if (!data) return { error: problemMessage(error, admin, t("admin.err.decisionNotSaved")) };
  revalidatePath(`${OPS_INTERNAL}/verification/${caseId}`);
  return {
    done: t("admin.verification.saved", { status: statusText(t, data.verificationCase.status) }),
  };
}
