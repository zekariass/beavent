"use server";

import type { ActionState } from "@/components/ops/ActionDialog";
import { adminT } from "@/lib/ops/language";
import { problemMessage, staffApi } from "@/lib/ops/session";

const reasonOf = (form: FormData) => String(form.get("reason") ?? "").trim();

/**
 * Suspends a vendor's listing: hidden from customers, no new requests, quotes or deposits; deposits being paid are let go.
 * Needs a fresh code; audited; the vendor is told the reason.
 */
export async function suspendListing(
  orgId: string,
  _: ActionState,
  form: FormData,
): Promise<ActionState> {
  const admin = await adminT();
  const { t } = admin;
  const reason = reasonOf(form);
  if (reason.length < 5) return { error: t("admin.err.reasonShort") };
  const { data, error } = await (
    await staffApi({ stepUp: true })
  ).POST("/v1/admin/vendors/{orgId}/suspension", {
    params: { path: { orgId } },
    body: { reason },
  });
  if (!data) return { error: problemMessage(error, admin, t("admin.err.notSaved")) };
  return { done: `suspended.${data.holdsReleased}` };
}

/** Lifts the suspension of a vendor's listing. Needs a fresh code; audited; the vendor is told. */
export async function restoreListing(
  orgId: string,
  _: ActionState,
  form: FormData,
): Promise<ActionState> {
  const admin = await adminT();
  const { t } = admin;
  const reason = reasonOf(form);
  if (reason.length < 5) return { error: t("admin.err.reasonShort") };
  const { data, error } = await (
    await staffApi({ stepUp: true })
  ).DELETE("/v1/admin/vendors/{orgId}/suspension", {
    params: { path: { orgId } },
    body: { reason },
  });
  if (!data) return { error: problemMessage(error, admin, t("admin.err.notSaved")) };
  return { done: "restored" };
}
