"use client";

import { createTranslator, scriptOf } from "@beavent/i18n";
import { fontVariables } from "@/lib/fonts";
import { primaryClass } from "@/components/events/ui";
import "@/app/globals.css";

/**
 * The last resort: the root layout itself failed, so there is no language from the address to read. The message is
 * shown in both languages, Amharic first (the default), each block marked with its own `lang`.
 */
export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  const languages = ["am", "en"] as const;
  return (
    <html lang="am" data-script={scriptOf("am")} className={`${fontVariables} h-full antialiased`}>
      <body className="flex min-h-full flex-col">
        <main className="bv-column flex max-w-3xl flex-1 flex-col items-start justify-center gap-6 py-16">
          {languages.map((language) => {
            const t = createTranslator(language);
            return (
              <section key={language} lang={language} data-script={scriptOf(language)}>
                <h1 role="alert" className="bv-type-title1 text-fg">
                  {t("site.error.title")}
                </h1>
                <p className="bv-type-body mt-2 max-w-prose text-fg-muted">
                  {t("site.error.body")}
                </p>
              </section>
            );
          })}
          <button type="button" onClick={() => retry()} className={primaryClass}>
            {createTranslator("am")("action.retry")} · {createTranslator("en")("action.retry")}
          </button>
        </main>
      </body>
    </html>
  );
}
