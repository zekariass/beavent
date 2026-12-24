"use server";

import type { ActionState } from "@/components/ops/ActionDialog";
import { adminT } from "@/lib/ops/language";
import { problemMessage, staffApi } from "@/lib/ops/session";

const reasonOf = (form: FormData) => String(form.get("reason") ?? "").trim();

/** Signs the person out of every device. Needs a fresh code; audited; the person is told. */
export async function endSessions(
  userId: string,
  _: ActionState,
  form: FormData,
): Promise<ActionState> {
  const admin = await adminT();
  const { t } = admin;
  const reason = reasonOf(form);
  if (reason.length < 5) return { error: t("admin.err.reasonShort") };
  const { data, error } = await (
    await staffApi({ stepUp: true })
  ).POST("/v1/admin/users/{userId}/sessions/revoke", {
    params: { path: { userId } },
    body: { reason },
  });
  if (!data) return { error: problemMessage(error, admin, t("admin.err.notSaved")) };
  return { done: `sessions_ended.${data.sessionsEnded}` };
}

/** Suspends an account and ends its sessions. Needs a fresh code; audited; the person is told. */
export async function suspend(
  userId: string,
  _: ActionState,
  form: FormData,
): Promise<ActionState> {
  const admin = await adminT();
  const { t } = admin;
  const reason = reasonOf(form);
  if (reason.length < 5) return { error: t("admin.err.reasonShort") };
  const { data, error } = await (
    await staffApi({ stepUp: true })
  ).POST("/v1/admin/users/{userId}/suspension", {
    params: { path: { userId } },
    body: { reason },
  });
  if (!data) return { error: problemMessage(error, admin, t("admin.err.notSaved")) };
  return { done: "suspended" };
}

/** Restores a suspended account. Needs a fresh code; audited; the person is told. */
export async function restore(
  userId: string,
  _: ActionState,
  form: FormData,
): Promise<ActionState> {
  const admin = await adminT();
  const { t } = admin;
  const reason = reasonOf(form);
  if (reason.length < 5) return { error: t("admin.err.reasonShort") };
  const { data, error } = await (
    await staffApi({ stepUp: true })
  ).DELETE("/v1/admin/users/{userId}/suspension", {
    params: { path: { userId } },
    body: { reason },
  });
  if (!data) return { error: problemMessage(error, admin, t("admin.err.notSaved")) };
  return { done: "restored" };
}
