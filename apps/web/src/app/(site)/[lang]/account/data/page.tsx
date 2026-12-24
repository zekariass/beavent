import type { Metadata } from "next";
import { connection } from "next/server";
import { PhoneSignIn } from "@/components/customer/PhoneSignIn";
import { RetryButton } from "@/components/customer/RetryButton";
import { YourData } from "@/components/customer/YourData";
import { SiteHeader } from "@/components/SiteHeader";
import { loadPrivacy } from "@/lib/customer/privacy";
import { routeLanguage, translator } from "@/lib/i18n";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/** Your data (B6): download a copy, pause the account, delete it (docs/security/data-protection.md). */
export default async function YourDataPage({ params }: PageProps<"/[lang]/account/data">) {
  await connection();
  const language = routeLanguage((await params).lang);
  const t = translator(language);
  const privacy = await loadPrivacy(language);
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <SiteHeader language={language} path="/account/data" />
      <main className="bv-column max-w-4xl flex flex-1 flex-col gap-6 pt-8 pb-12">
        <h1 className="bv-display-m">{t("yourData.title")}</h1>
        {privacy.state === "signedOut" ? (
          <section className="flex flex-col items-start gap-3">
            <p className="bv-type-body max-w-prose text-fg-muted">{t("yourData.signedOut")}</p>
            <PhoneSignIn language={language} />
          </section>
        ) : privacy.state === "error" ? (
          <section role="alert" className="flex flex-col items-start gap-2 py-6">
            <p className="bv-type-body max-w-prose text-fg">{t("yourData.error")}</p>
            <RetryButton label={t("action.retry")} />
          </section>
        ) : (
          <>
            <p className="bv-type-body max-w-prose text-fg-muted">{t("yourData.intro")}</p>
            <YourData language={language} initial={privacy.overview} />
          </>
        )}
      </main>
    </div>
  );
}
