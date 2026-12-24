"use server";

import { revalidatePath } from "next/cache";
import { problemMessage } from "@/lib/business/session";
import { actingClient, proofFrom, stepUpNeeded } from "@/lib/business/step-up";

export interface EmbedFormState {
  error?: string;
  done?: boolean;
  /** The list of origins changed, so a fresh one-time code is asked for first (the same panel as payout changes). */
  stepUp?: boolean;
  origins?: string[];
  language?: "am" | "en";
  colorMode?: "AUTO" | "LIGHT" | "DARK";
}

/**
 * Saves the widget settings: one origin per line; the API refuses anything but exact https origins. Changing the list
 * needs a fresh one-time code (the first try answers `stepUp`, then it is sent again with the code); language and colour
 * alone, and an empty list, do not.
 */
export async function saveEmbedSettings(
  language: string,
  orgId: string,
  _: EmbedFormState,
  form: FormData,
): Promise<EmbedFormState> {
  const origins = String(form.get("origins") ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const lang = form.get("language") === "en" ? "en" : "am";
  const mode = ["LIGHT", "DARK"].includes(String(form.get("colorMode")))
    ? (String(form.get("colorMode")) as "LIGHT" | "DARK")
    : "AUTO";
  const acting = await actingClient(language, proofFrom(form));
  if ("error" in acting)
    return { stepUp: true, error: acting.error, origins, language: lang, colorMode: mode };
  const { data, error } = await acting.api.PUT("/v1/orgs/{orgId}/embed-settings", {
    params: { path: { orgId } },
    body: { allowedOrigins: origins, language: lang, colorMode: mode },
  });
  if (!data) {
    if (stepUpNeeded(error)) return { stepUp: true, origins, language: lang, colorMode: mode };
    return { error: problemMessage(error, language), origins, language: lang, colorMode: mode };
  }
  revalidatePath(`/${language}/business/o/${orgId}/embed`);
  return {
    done: true,
    origins: data.allowedOrigins,
    language: lang,
    colorMode: mode,
  };
}
