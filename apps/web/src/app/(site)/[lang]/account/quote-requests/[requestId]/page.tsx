import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { PhoneSignIn } from "@/components/customer/PhoneSignIn";
import { SiteHeader } from "@/components/SiteHeader";
import { ListFailed } from "@/components/vendors/ListFailed";
import { QuoteCompare } from "@/components/vendors/QuoteCompare";
import { routeLanguage, translator } from "@/lib/i18n";
import { readRequest, withCustomer } from "@/lib/vendors/data";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/** The time of this request: the page is rendered once per request on the server. */
const requestTime = () => Date.now();

/** One quote request: its quotes to compare and accept, the vendors that have not answered, and what can still be done. */
export default async function QuoteRequestPage({
  params,
  searchParams,
}: PageProps<"/[lang]/account/quote-requests/[requestId]">) {
  await connection();
  const { lang, requestId } = await params;
  const language = routeLanguage(lang);
  const t = translator(language);
  const query = await searchParams;
  const read = await withCustomer(language, (api) => readRequest(api, requestId));
  const one = (key: string) => {
    const value = query[key];
    return Array.isArray(value) ? value[0] : value;
  };
  const sent = Number(one("sent"));
  if (read.signedIn && "error" in read && read.error === 404) notFound();

  return (
    <div className="flex min-h-full flex-1 flex-col">
      <SiteHeader language={language} path={`/account/quote-requests/${requestId}`} />
      <main className="bv-column flex max-w-5xl flex-1 flex-col gap-6 py-6 pb-28 lg:pb-12">
        {!read.signedIn ? (
          <section className="mx-auto flex w-full max-w-md flex-col gap-5 py-8">
            <h1 className="bv-display-m">{t("vendorsWeb.signedOut.title")}</h1>
            <p className="bv-type-body text-lg text-fg-muted">{t("eventServices.signedOut")}</p>
            <PhoneSignIn language={language} />
          </section>
        ) : "error" in read ? (
          <ListFailed language={language} message={t("eventServices.compare.error")} />
        ) : (
          <QuoteCompare
            initial={read.value}
            language={language}
            now={requestTime()}
            wanted={one("quote")}
            sent={Number.isInteger(sent) && sent > 0 ? sent : undefined}
          />
        )}
      </main>
    </div>
  );
}
