import { RetryButton } from "@/components/customer/RetryButton";
import { translator } from "@/lib/i18n";
import type { Language } from "@beavent/i18n";

/** Loading something failed: say so in words and offer a retry, with the page's header still around it. */
export function ListFailed({ language, message }: { language: Language; message: string }) {
  const t = translator(language);
  return (
    <div className="flex flex-col items-start gap-2 py-10">
      <p role="alert" className="bv-type-title2 text-fg">
        {message}
      </p>
      <RetryButton label={t("action.retry")} />
    </div>
  );
}
