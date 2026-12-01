"use server";

import { revalidatePath } from "next/cache";
import { OPS_INTERNAL } from "@/lib/admin-path";
import { problemText, staffApi } from "@/lib/ops/session";

export interface PolicyState {
  error?: string;
  done?: string;
}

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

export async function changePolicy(
  marketCode: string,
  cause: string,
  _: PolicyState,
  form: FormData,
): Promise<PolicyState> {
  const percent = Number(text(form, "percent"));
  if (!Number.isInteger(percent) || percent < 0 || percent > 100) {
    return { error: "The share is a whole number from 0 to 100." };
  }
  const reason = text(form, "reason");
  if (reason.length < 5) return { error: "Say why, in a few words. It is kept in the audit log." };
  const { data, error } = await (
    await staffApi({ stepUp: true })
  ).PUT("/v1/admin/fee-refund-policies/{marketCode}/{cause}", {
    params: {
      path: { marketCode, cause: cause as "GOODWILL" },
    },
    body: { returnedBps: percent * 100, reason },
  });
  if (!data) return { error: problemText(error, "It was not saved.") };
  revalidatePath(`${OPS_INTERNAL}/fee-policies`);
  return { done: "Saved. It applies to refunds made from now on." };
}
