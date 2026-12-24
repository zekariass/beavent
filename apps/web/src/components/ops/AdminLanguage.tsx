"use client";

import { createTranslator, type Language, type Translate } from "@beavent/i18n";
import { createContext, useContext, useMemo, type ReactNode } from "react";

const AdminLanguageContext = createContext<Language>("en");

/** Gives the console's client components the staff member's language (the server components use `adminT()`). */
export function AdminLanguage({ language, children }: { language: Language; children: ReactNode }) {
  return <AdminLanguageContext.Provider value={language}>{children}</AdminLanguageContext.Provider>;
}

/** The console's language and a translator for it, for client components. */
export function useAdminT(): { language: Language; t: Translate } {
  const language = useContext(AdminLanguageContext);
  return useMemo(() => ({ language, t: createTranslator(language) }), [language]);
}
