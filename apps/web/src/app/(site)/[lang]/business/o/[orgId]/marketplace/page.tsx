import { routeLanguage, translator } from "@/lib/i18n";
import { portalApi, unwrap } from "@/lib/business/session";
import { CheckRow, Notice, PageHeader, Section, listClass } from "@/components/business/ui";
import { MarketplaceButton } from "./MarketplaceButton";

/** Being found in search: where the business stands, what it still needs, and the one thing it can do next. */
export default async function MarketplacePage({
  params,
}: PageProps<"/[lang]/business/o/[orgId]/marketplace">) {
  const { lang, orgId } = await params;
  const language = routeLanguage(lang);
  const t = translator(language);
  const status = unwrap(
    await (
      await portalApi(language)
    ).GET("/v1/orgs/{orgId}/marketplace", { params: { path: { orgId } } }),
  );
  const button = (requested: boolean, label: string, primary?: boolean) => (
    <MarketplaceButton
      language={language}
      orgId={orgId}
      requested={requested}
      label={label}
      primary={primary}
    />
  );
  const tone = {
    LISTED: "success",
    PENDING_REVIEW: "warning",
    DELISTED: "danger",
    HIDDEN: "info",
  } as const;
  const showNeeds = status.status === "HIDDEN" || status.status === "LISTED";
  return (
    <>
      <PageHeader title={t("portal.marketplace.title")} subtitle={t("portal.marketplace.intro")} />
      <div className="flex max-w-160 flex-col gap-6">
        <Notice tone={tone[status.status]}>
          {t(`portal.marketplace.status.${status.status}`)}
          {status.note ? <> {t("portal.marketplace.note", { note: status.note })}</> : null}
        </Notice>
        {status.status === "PENDING_REVIEW" ? (
          <>
            <p className="bv-type-body text-fg-muted">{t("portal.marketplace.pendingHint")}</p>
            {button(false, t("portal.marketplace.withdraw"))}
          </>
        ) : status.status === "DELISTED" ? (
          <p className="bv-type-body text-fg-muted">{t("portal.marketplace.delistedHint")}</p>
        ) : null}
        {showNeeds ? (
          <Section title={t("portal.marketplace.needs")}>
            <ul className={listClass.replace("border-y", "border-b")}>
              {status.requirements.map((r) => (
                <CheckRow key={r.code} done={r.met}>
                  {t(`portal.marketplace.req.${r.code}`)}
                  <span className="sr-only">
                    {" "}
                    {r.met ? t("portal.marketplace.met") : t("portal.marketplace.missing")}
                  </span>
                </CheckRow>
              ))}
            </ul>
          </Section>
        ) : null}
        {status.status === "LISTED" ? button(false, t("portal.marketplace.unlist")) : null}
        {status.status === "HIDDEN" && status.canRequest
          ? button(true, t("portal.marketplace.ask"), true)
          : null}
      </div>
    </>
  );
}
