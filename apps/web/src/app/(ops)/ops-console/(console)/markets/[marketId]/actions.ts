"use server";

import { adminT } from "@/lib/ops/language";
import { problemMessage, staffApi } from "@/lib/ops/session";
import type { ActionState } from "@/components/ops/ActionDialog";

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

/** Records that a manual gate is met. Needs a fresh code; audited. */
export async function confirmGate(
  marketId: string,
  gateCode: string,
  _: ActionState,
  form: FormData,
): Promise<ActionState> {
  const admin = await adminT();
  const { t } = admin;
  const note = text(form, "reason");
  if (note.length < 3) return { error: t("admin.err.noteShort") };
  const { data, error } = await (
    await staffApi({ stepUp: true })
  ).PUT("/v1/admin/markets/{marketId}/readiness/{gateCode}/confirmation", {
    params: { path: { marketId, gateCode } },
    body: { note },
  });
  if (!data) return { error: problemMessage(error, admin, t("admin.err.notSaved")) };
  return { done: "gate_confirmed" };
}

/** Withdraws the confirmation of a manual gate. Needs a fresh code; audited. */
export async function withdrawGate(
  marketId: string,
  gateCode: string,
  _: ActionState,
  form: FormData,
): Promise<ActionState> {
  const admin = await adminT();
  const { t } = admin;
  const reason = text(form, "reason");
  if (reason.length < 3) return { error: t("admin.err.reasonShort3") };
  const { response, error } = await (
    await staffApi({ stepUp: true })
  ).DELETE("/v1/admin/markets/{marketId}/readiness/{gateCode}/confirmation", {
    params: { path: { marketId, gateCode }, query: { reason } },
  });
  if (!response.ok) return { error: problemMessage(error, admin, t("admin.err.notSaved")) };
  return { done: "gate_withdrawn" };
}

/** Moves a market to PILOT, LIVE or PAUSED. Needs a fresh code; going LIVE is refused unless every gate is met. */
export async function changeMarketStatus(
  marketId: string,
  status: "PILOT" | "LIVE" | "PAUSED",
  _: ActionState,
  form: FormData,
): Promise<ActionState> {
  const admin = await adminT();
  const { t } = admin;
  const reason = text(form, "reason");
  if (reason.length < 5) return { error: t("admin.err.reasonShort") };
  const { data, error } = await (
    await staffApi({ stepUp: true })
  ).PUT("/v1/admin/markets/{marketId}/status", {
    params: { path: { marketId } },
    body: { status, reason },
  });
  if (!data) return { error: problemMessage(error, admin, t("admin.err.notSaved")) };
  return { done: `status_${status.toLowerCase()}` };
}
