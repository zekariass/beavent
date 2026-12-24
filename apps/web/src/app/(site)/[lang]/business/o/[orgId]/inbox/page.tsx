import { BusinessInboxList } from "@/components/business/BusinessInboxList";
import { RetryButton } from "@/components/customer/RetryButton";
import { portalApi } from "@/lib/business/session";
import { routeLanguage, translator } from "@/lib/i18n";

/** The business inbox: what the business heard, newest first (bookings, requests, reviews and payouts). */
export default async function BusinessInboxPage({
  params,
}: PageProps<"/[lang]/business/o/[orgId]/inbox">) {
  const { lang } = await params;
  const language = routeLanguage(lang);
  const t = translator(language);
  const api = await portalApi(language);
  const result = await api
    .GET("/v1/me/inbox", { params: { query: { language: language === "am" ? "am" : "en" } } })
    .catch(() => null);
  const page = result?.data;
  return (
    <>
      <header className="flex flex-col gap-1">
        <h1 className="bv-type-display text-balance">{t("inbox.title")}</h1>
        <p className="bv-type-body max-w-2xl text-fg-muted">{t("business-app-gaps.inbox.intro")}</p>
      </header>
      {page ? (
        <BusinessInboxList language={language} initial={page} />
      ) : (
        <section role="alert" className="flex flex-col items-start gap-2 py-6">
          <h2 className="bv-type-title2 text-fg">{t("inbox.error.title")}</h2>
          <p className="bv-type-body max-w-prose text-fg-muted">{t("inbox.error.body")}</p>
          <RetryButton label={t("action.retry")} />
        </section>
      )}
    </>
  );
}
