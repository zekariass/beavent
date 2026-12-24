"use server";

import { revalidatePath } from "next/cache";
import { routeLanguage, translator } from "@/lib/i18n";
import { portalApi, problemMessage } from "@/lib/business/session";

export interface AutomationState {
  error?: string;
  done?: string;
}

/** Turns one automation on or off and saves its days, channels and template (plan 8.5). */
export async function saveAutomation(
  language: string,
  orgId: string,
  trigger: string,
  _: AutomationState,
  form: FormData,
): Promise<AutomationState> {
  const t = translator(routeLanguage(language));
  const days = Number(form.get("days") ?? "");
  const { data, error } = await (
    await portalApi(language)
  ).PUT("/v1/orgs/{orgId}/marketing/automations/{trigger}", {
    params: { path: { orgId, trigger } },
    body: {
      enabled: form.get("enabled") === "on",
      days: Number.isInteger(days) && days > 0 ? days : undefined,
      channels: form.getAll("channels").map(String),
      segmentId: String(form.get("segmentId") ?? "") || undefined,
      texts: {
        en: String(form.get("textEn") ?? ""),
        am: String(form.get("textAm") ?? ""),
      },
      subjects: {
        en: String(form.get("subjectEn") ?? ""),
        am: String(form.get("subjectAm") ?? ""),
      },
    },
  });
  if (!data) return { error: problemMessage(error, language, t("portal.marketing.error")) };
  revalidatePath(`/${language}/business/o/${orgId}/marketing/automations`);
  return { done: t("portal.marketing.auto.saved") };
}
