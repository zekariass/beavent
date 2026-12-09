import Link from "next/link";
import { LanguageSwitch } from "@/components/LanguageSwitch";
import { WorkspaceNav } from "@/components/business/WorkspaceNav";
import { routeLanguage, translator } from "@/lib/i18n";
import { portalApi, unwrap } from "@/lib/business/session";
import { signOut } from "../../actions";

/**
 * Partner-portal shell (COMPONENT_GUIDELINES.md §9 AppShell): a 240 px sidebar on desktop with the business name,
 * sections and account actions; a top bar with scrolling section links below 1024 px.
 */
export default async function WorkspaceLayout({
  children,
  params,
}: LayoutProps<"/[lang]/business/o/[orgId]">) {
  const { lang, orgId } = await params;
  const language = routeLanguage(lang);
  const t = translator(language);
  const org = unwrap(
    await (await portalApi(language)).GET("/v1/orgs/{orgId}", { params: { path: { orgId } } }),
  );
  // Customers' requests for money back: the link is for those who may answer them, with how many wait.
  const waiting = (
    await (
      await portalApi(language)
    ).GET("/v1/orgs/{orgId}/refund-requests/waiting", {
      params: { path: { orgId } },
    })
  ).data;
  const base = `/${language}/business/o/${orgId}`;
  const links = [
    [`${base}/calendar`, t("portal.nav.calendar")],
    [`${base}/clients`, t("portal.nav.clients")],
    [`${base}/forms`, t("portal.nav.forms")],
    [`${base}/services`, t("portal.nav.menu")],
    [`${base}/team`, t("portal.nav.team")],
    [`${base}/rota`, t("portal.nav.rota")],
    [`${base}/policies`, t("portal.nav.policies")],
    [`${base}/sell`, t("portal.nav.sell")],
    [`${base}/products`, t("portal.nav.products")],
    ...(waiting
      ? ([
          [
            `${base}/refund-requests`,
            waiting.count > 0
              ? `${t("portal.nav.refundRequests")} (${waiting.count})`
              : t("portal.nav.refundRequests"),
          ],
        ] as const)
      : []),
    [`${base}/cash`, t("portal.nav.cash")],
    [`${base}/gift-cards`, t("portal.nav.giftCards")],
    [`${base}/earnings`, t("portal.nav.earnings")],
    [`${base}/finance`, t("portal.nav.finance")],
    [`${base}/verification`, t("portal.nav.verification")],
    [`${base}/get-paid`, t("portal.nav.getPaid")],
    [`${base}/marketplace`, t("portal.nav.marketplace")],
    [`${base}/reviews`, t("portal.nav.reviews")],
    [`${base}/events`, t("portal.nav.events")],
    [`${base}/marketing`, t("portal.nav.marketing")],
    [`${base}/share`, t("portal.nav.share")],
    [`${base}/embed`, t("portal.nav.embed")],
  ] as const;
  return (
    <div className="flex flex-1 flex-col lg:flex-row">
      <aside className="flex shrink-0 flex-col gap-4 border-b border-border bg-surface px-4 py-3 lg:w-60 lg:border-r lg:border-b-0 lg:py-6 print:hidden">
        <Link
          href={`/${language}/business/orgs`}
          className="bv-type-title2 rounded-lg px-3 hover:text-primary"
          title={t("portal.nav.switch")}
        >
          {org.displayName}
        </Link>
        <WorkspaceNav links={links} label={org.displayName} />
        <div className="flex items-center gap-4 px-3 lg:mt-auto lg:flex-col lg:items-start">
          <LanguageSwitch
            current={language}
            path={`/business/o/${orgId}/services`}
            label={t("language.label")}
          />
          <form action={signOut.bind(null, language)}>
            <button className="bv-type-label text-fg-muted underline hover:text-fg">
              {t("portal.signOut")}
            </button>
          </form>
        </div>
      </aside>
      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-8 px-6 py-8">
        {children}
      </main>
    </div>
  );
}
