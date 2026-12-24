"use server";

import { revalidatePath } from "next/cache";
import { OPS_INTERNAL } from "@/lib/admin-path";
import { parsePhone } from "@beavent/i18n";
import { adminT } from "@/lib/ops/language";
import { problemMessage, staffApi } from "@/lib/ops/session";

export interface ContactsState {
  error?: string;
  saved?: boolean;
}

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

/** Replaces a market's support contacts. Needs a fresh code; audited. Blank fields are removed. */
export async function saveSupportContacts(
  marketId: string,
  _: ContactsState,
  form: FormData,
): Promise<ContactsState> {
  const admin = await adminT();
  const { t } = admin;
  const reason = text(form, "reason");
  if (reason.length < 5) return { error: t("admin.err.reasonShort") };
  const typedPhone = text(form, "phone");
  const phone = typedPhone ? parsePhone(typedPhone) : null;
  if (phone && !phone.ok) return { error: t("phone.invalid") };
  const { data, error } = await (
    await staffApi({ stepUp: true })
  ).PUT("/v1/admin/markets/{marketId}/support-contacts", {
    params: { path: { marketId } },
    body: {
      phone: phone?.ok ? phone.e164 : "",
      email: text(form, "email"),
      hours: text(form, "hours"),
      days: text(form, "days").toUpperCase(),
      escalation: text(form, "escalation"),
      outOfHoursMessage: { en: text(form, "messageEn"), am: text(form, "messageAm") },
      reason,
    },
  });
  if (!data) return { error: problemMessage(error, admin, t("admin.err.notSaved")) };
  revalidatePath(`${OPS_INTERNAL}/support-settings`);
  return { saved: true };
}
