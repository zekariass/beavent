"use server";

import { revalidatePath } from "next/cache";
import { portalApi, problemText } from "@/lib/business/session";

export interface EmbedFormState {
  error?: string;
  done?: boolean;
  origins?: string[];
  language?: "am" | "en";
  colorMode?: "AUTO" | "LIGHT" | "DARK";
}

/** Saves the widget settings: one origin per line; the API refuses anything but exact https origins. */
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
  const { data, error } = await (
    await portalApi(language)
  ).PUT("/v1/orgs/{orgId}/embed-settings", {
    params: { path: { orgId } },
    body: { allowedOrigins: origins, language: lang, colorMode: mode },
  });
  if (!data) return { error: problemText(error), origins, language: lang, colorMode: mode };
  revalidatePath(`/${language}/business/o/${orgId}/embed`);
  return {
    done: true,
    origins: data.allowedOrigins,
    language: lang,
    colorMode: mode,
  };
}
