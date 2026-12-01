"use server";

import { revalidatePath } from "next/cache";
import { parse } from "@beavent/money";
import { OPS_INTERNAL } from "@/lib/admin-path";
import { problemText, staffApi } from "@/lib/ops/session";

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
  const mode = text(form, "mode");
  if (mode !== "SPLIT_TOP_UP" && mode !== "INVOICE") return { error: "Choose how it pays back." };
  const percent = Number(text(form, "percent"));
  if (!Number.isInteger(percent) || percent < 0 || percent > 100) {
    return { error: "The share of a payment is a whole number from 0 to 100." };
  }
  const limitText = text(form, "limit");
  const limit = limitText === "" ? null : minor(limitText, currency);
  if (limitText !== "" && (limit === null || limit < 0))
    return { error: "The limit is not an amount." };
  const reason = text(form, "reason");
  if (reason.length < 5) return { error: "Say why, in a few words. It is kept in the audit log." };
  const { data, error } = await (
    await staffApi({ stepUp: true })
  ).PUT("/v1/admin/orgs/{orgId}/recovery-terms", {
    params: { path: { orgId }, query: { currency } },
    body: { mode, capBps: percent * 100, exposureCapMinor: limit, reason },
  });
  if (!data) return { error: problemText(error, "It was not saved.") };
  revalidatePath(`${OPS_INTERNAL}/receivables`);
  return { done: "Saved." };
}

export async function recordTransfer(
  orgId: string,
  currency: string,
  _: ReceivableState,
  form: FormData,
): Promise<ReceivableState> {
  const amount = minor(text(form, "amount"), currency);
  if (amount === null || amount <= 0) return { error: "The amount is not an amount." };
  const reference = text(form, "reference");
  if (!reference) return { error: "Give the reference of the transfer." };
  const { data, error } = await (
    await staffApi({ stepUp: true })
  ).POST("/v1/admin/orgs/{orgId}/recoveries", {
    params: { path: { orgId } },
    body: { currency, amountMinor: amount, reference },
  });
  if (!data) return { error: problemText(error, "It was not saved.") };
  revalidatePath(`${OPS_INTERNAL}/receivables`);
  return { done: "Recorded." };
}
