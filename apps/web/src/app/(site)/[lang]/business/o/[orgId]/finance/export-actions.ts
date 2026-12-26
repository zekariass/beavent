"use server";

import { routeLanguage, translator } from "@/lib/i18n";
import { sendStepUpCode, stepUpClient } from "@/lib/business/step-up";

export interface FinanceExportState {
  challengeId?: string;
  sentTo?: string;
  error?: string;
  /** A code went out a moment ago: the seconds to wait before asking again, at most (the form counts them down). */
  wait?: number;
  /** The file, once the code was right. */
  csv?: string;
  filename?: string;
}

/**
 * The period's money movements as a spreadsheet. It holds the business's whole money trail, so a fresh code comes
 * first (two steps in one form: send the code, then make the file).
 */
export async function exportFinance(
  language: string,
  orgId: string,
  from: string,
  to: string,
  state: FinanceExportState,
  form: FormData,
): Promise<FinanceExportState> {
  const t = translator(routeLanguage(language));
  if (!state.challengeId) {
    const sent = await sendStepUpCode(language);
    return "error" in sent ? { error: sent.error, wait: sent.wait } : sent;
  }
  const stepped = await stepUpClient(
    language,
    state.challengeId,
    String(form.get("code") ?? "").trim(),
  );
  if ("error" in stepped) return { ...state, error: stepped.error };
  const { data, response } = await stepped.api.GET("/v1/orgs/{orgId}/finance/export", {
    params: { path: { orgId }, query: { from, to } },
    parseAs: "text",
  });
  if (data === undefined || !response.ok) return { error: t("finance.export.error.file") };
  return { csv: data, filename: `beavent-${from}-${to}.csv` };
}
