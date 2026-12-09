// Server-only: the admin console's language (staff choose it once; kept in a cookie, default English).
import { createTranslator, isLanguage, type Language, type Translate } from "@beavent/i18n";
import { cookies } from "next/headers";

export const ADMIN_LANGUAGE_COOKIE = "bv_admin_lang";
/** The console is offered in Amharic and English. */
export const ADMIN_LANGUAGES = ["en", "am"] as const satisfies readonly Language[];

export async function adminLanguage(): Promise<Language> {
  const value = (await cookies()).get(ADMIN_LANGUAGE_COOKIE)?.value;
  return isLanguage(value) && (ADMIN_LANGUAGES as readonly string[]).includes(value) ? value : "en";
}

/** The language and a translator for it, for one request. */
export async function adminT(): Promise<{ language: Language; t: Translate }> {
  const language = await adminLanguage();
  return { language, t: createTranslator(language) };
}

/** The wording of the "confirm it is you" panel in the console's language. */
export function confirmText(t: Translate, what: string) {
  return {
    intro: t("admin.stepUp.intro", { what }),
    codeLabel: t("admin.stepUp.codeSent"),
    send: t("admin.stepUp.send"),
    confirm: t("admin.stepUp.confirm"),
  };
}
