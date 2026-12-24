"use server";

import { minorFromInput } from "@beavent/money";
import { revalidatePath } from "next/cache";
import { portalApi, problemMessage } from "@/lib/business/session";
import { routeLanguage, translator } from "@/lib/i18n";

export interface FormState {
  error?: string;
  done?: string;
}

const num = (form: FormData, name: string) => Number(form.get(name) ?? 0);

export async function savePolicy(
  language: string,
  orgId: string,
  _: FormState,
  form: FormData,
): Promise<FormState> {
  const mode = String(form.get("depositMode")) as "NONE" | "PERCENT" | "FIXED" | "FULL";
  const deposit =
    mode === "PERCENT"
      ? { mode, percent: num(form, "depositPercent") }
      : mode === "FIXED"
        ? { mode, fixedMinor: minorFromInput(String(form.get("depositFixed") ?? "")) ?? 0 }
        : { mode };
  const { data, error } = await (
    await portalApi(language)
  ).PUT("/v1/orgs/{orgId}/booking-policies", {
    params: { path: { orgId } },
    body: {
      minNoticeMinutes: num(form, "minNoticeMinutes"),
      maxAdvanceDays: num(form, "maxAdvanceDays"),
      slotIntervalMinutes: num(form, "slotIntervalMinutes") as 15,
      requiresApproval: form.get("requiresApproval") === "on",
      allowPayAtVenue: form.get("allowPayAtVenue") === "on",
      deposit: { ...deposit, appliesTo: "EVERYONE" },
      cancellationWindowMinutes: num(form, "cancellationHours") * 60,
      lateCancelFeePercent: num(form, "lateCancelFeePercent"),
      noShowFeePercent: num(form, "noShowFeePercent"),
    },
  });
  if (!data) return { error: problemMessage(error, language) };
  revalidatePath(`/${language}/business/o/${orgId}/policies`);
  return { done: "✓" };
}

/** Deletes a rule that applies to one location or service (the organization's own rules are not deleted). */
export async function deletePolicy(
  language: string,
  orgId: string,
  policyId: string,
): Promise<FormState> {
  const t = translator(routeLanguage(language));
  const { response, error } = await (
    await portalApi(language)
  ).DELETE("/v1/orgs/{orgId}/booking-policies/{policyId}", {
    params: { path: { orgId, policyId } },
  });
  if (!response.ok) {
    return { error: problemMessage(error, language, t("catalogue.policies.error")) };
  }
  revalidatePath(`/${language}/business/o/${orgId}/policies`);
  return { done: t("catalogue.policies.deleted") };
}
