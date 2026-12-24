"use server";

import { revalidatePath } from "next/cache";
import { parse } from "@beavent/money";
import { OPS_INTERNAL } from "@/lib/admin-path";
import { adminT } from "@/lib/ops/language";
import { problemMessage, staffApi } from "@/lib/ops/session";

export interface ReceivableState {
  error?: string;
  done?: string;
}

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

/** An amount in whole currency units ("1,500.50") as minor units; null when it is not an amount. */
function minor(value: string, currency: string): number | null {
  try {
    return parse(value, currency).amountMinor;
  } catch {
    return null;
  }
}

export async function setTerms(
  orgId: string,
  currency: string,
  _: ReceivableState,
  form: FormData,
): Promise<ReceivableState> {
  const admin = await adminT();
  const { t } = admin;
  const mode = text(form, "mode");
  if (mode !== "SPLIT_TOP_UP" && mode !== "INVOICE") return { error: t("admin.recv.chooseMode") };
  const percent = Number(text(form, "percent"));
  if (!Number.isInteger(percent) || percent < 0 || percent > 100) {
    return { error: t("admin.recv.badPercent") };
  }
  const limitText = text(form, "limit");
  const limit = limitText === "" ? null : minor(limitText, currency);
  if (limitText !== "" && (limit === null || limit < 0)) return { error: t("admin.recv.badLimit") };
  const reason = text(form, "reason");
  if (reason.length < 5) return { error: t("admin.err.reasonShort") };
  const { data, error } = await (
    await staffApi({ stepUp: true })
  ).PUT("/v1/admin/orgs/{orgId}/recovery-terms", {
    params: { path: { orgId }, query: { currency } },
    body: { mode, capBps: percent * 100, exposureCapMinor: limit, reason },
  });
  if (!data) return { error: problemMessage(error, admin, t("admin.err.notSaved")) };
  revalidatePath(`${OPS_INTERNAL}/receivables`);
  return { done: t("admin.savedShort") };
}

export async function recordTransfer(
  orgId: string,
  currency: string,
  _: ReceivableState,
  form: FormData,
): Promise<ReceivableState> {
  const admin = await adminT();
  const { t } = admin;
  const amount = minor(text(form, "amount"), currency);
  if (amount === null || amount <= 0) return { error: t("admin.recv.badAmount") };
  const reference = text(form, "reference");
  if (!reference) return { error: t("admin.recv.needRef") };
  const { data, error } = await (
    await staffApi({ stepUp: true })
  ).POST("/v1/admin/orgs/{orgId}/recoveries", {
    params: { path: { orgId } },
    body: { currency, amountMinor: amount, reference },
  });
  if (!data) return { error: problemMessage(error, admin, t("admin.err.notSaved")) };
  revalidatePath(`${OPS_INTERNAL}/receivables`);
  return { done: t("admin.recv.recorded") };
}
