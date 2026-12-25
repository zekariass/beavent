"use server";

import type { ActionState } from "@/components/ops/ActionDialog";
import { adminT } from "@/lib/ops/language";
import { problemMessage, staffApi } from "@/lib/ops/session";

/**
 * Cancels a confirmed vendor booking as the customer's or the vendor's own cancellation (that side's terms, the same
 * refund path; docs/11 §4). Always needs a fresh code; audited with the reason; both sides are told. Repeating it gives
 * nothing more back.
 */
export async function cancelBooking(
  bookingId: string,
  onBehalfOf: "CUSTOMER" | "VENDOR",
  _: ActionState,
  form: FormData,
): Promise<ActionState> {
  const admin = await adminT();
  const { t } = admin;
  const reason = String(form.get("reason") ?? "").trim();
  if (reason.length < 5) return { error: t("admin.err.reasonShort") };
  const { data, error } = await (
    await staffApi({ stepUp: true })
  ).POST("/v1/admin/vendor-bookings/{bookingId}/cancellation", {
    params: { path: { bookingId } },
    body: { onBehalfOf, reason },
  });
  if (!data) return { error: problemMessage(error, admin, t("admin.err.notSaved")) };
  return { done: "cancelled" };
}
