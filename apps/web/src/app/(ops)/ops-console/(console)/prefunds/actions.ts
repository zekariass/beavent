"use server";

import { formatDisplay, minorFromInput, money } from "@beavent/money";
import { revalidatePath } from "next/cache";
import { OPS_INTERNAL } from "@/lib/admin-path";
import { adminT } from "@/lib/ops/language";
import { problemMessage, staffApi } from "@/lib/ops/session";

export interface PrefundState {
  error?: string;
  done?: string;
}

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

/** Records money the organization paid in advance for the refunds of an event it cancelled (step-up, audited). */
export async function recordPrefund(
  orgId: string,
  currency: string,
  _: PrefundState,
  form: FormData,
): Promise<PrefundState> {
  const admin = await adminT();
  const { t } = admin;
  const amount = minorFromInput(text(form, "amount"), currency);
  if (amount === null || amount <= 0) return { error: t("admin.recv.badAmount") };
  const reference = text(form, "reference");
  if (reference.length < 3) return { error: t("admin.prefund.needRef") };
  const { data, error } = await (
    await staffApi({ stepUp: true })
  ).POST("/v1/admin/orgs/{orgId}/prefunds", {
    params: { path: { orgId } },
    body: { currency, amountMinor: amount, reference },
  });
  if (!data) return { error: problemMessage(error, admin, t("admin.err.notSaved")) };
  revalidatePath(`${OPS_INTERNAL}/prefunds`);
  return {
    done: t("admin.prefund.recorded", {
      amount: formatDisplay(money(amount, currency), admin.language),
    }),
  };
}
