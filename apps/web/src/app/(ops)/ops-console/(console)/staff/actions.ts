"use server";

import type { ActionState } from "@/components/ops/ActionDialog";
import { parsePhone } from "@beavent/i18n";
import { adminT } from "@/lib/ops/language";
import { problemMessage, staffApi } from "@/lib/ops/session";

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

/** Absent = all markets. */
const marketOf = (form: FormData) => text(form, "market") || undefined;

/** Gives an existing account a staff role. Needs a fresh code; audited. */
export async function inviteStaff(_: ActionState, form: FormData): Promise<ActionState> {
  const admin = await adminT();
  const { t } = admin;
  const contact = text(form, "contact");
  const reason = text(form, "reason");
  if (!contact) return { error: t("admin.staff.err.contact") };
  if (reason.length < 5) return { error: t("admin.err.reasonShort") };
  const phone = contact.includes("@") ? null : parsePhone(contact);
  if (phone && !phone.ok) return { error: t("phone.invalid") };
  const who = phone?.ok ? { phone: phone.e164 } : { email: contact };
  const { data, error } = await (
    await staffApi({ stepUp: true })
  ).POST("/v1/admin/staff", {
    body: { ...who, roleCode: text(form, "role"), marketCode: marketOf(form), reason },
  });
  if (!data) return { error: problemMessage(error, admin, t("admin.err.notSaved")) };
  return { done: "granted" };
}

/** Changes the role or market of one grant. Needs a fresh code; audited. */
export async function changeStaff(
  grantId: string,
  _: ActionState,
  form: FormData,
): Promise<ActionState> {
  const admin = await adminT();
  const { t } = admin;
  const reason = text(form, "reason");
  if (reason.length < 5) return { error: t("admin.err.reasonShort") };
  const { data, error } = await (
    await staffApi({ stepUp: true })
  ).PUT("/v1/admin/staff/grants/{grantId}", {
    params: { path: { grantId } },
    body: { roleCode: text(form, "role"), marketCode: marketOf(form), reason },
  });
  if (!data) return { error: problemMessage(error, admin, t("admin.err.notSaved")) };
  return { done: "changed" };
}

/** Takes one role away; the person's console sessions end. Needs a fresh code; audited. */
export async function removeStaff(
  grantId: string,
  _: ActionState,
  form: FormData,
): Promise<ActionState> {
  const admin = await adminT();
  const { t } = admin;
  const reason = text(form, "reason");
  if (reason.length < 5) return { error: t("admin.err.reasonShort") };
  const { data, error } = await (
    await staffApi({ stepUp: true })
  ).POST("/v1/admin/staff/grants/{grantId}/revoke", {
    params: { path: { grantId } },
    body: { reason },
  });
  if (!data) return { error: problemMessage(error, admin, t("admin.err.notSaved")) };
  return { done: `removed.${data.sessionsEnded}` };
}
