import Link from "next/link";
import { formatDuration, localized } from "@beavent/i18n";
import { Chevron, PageHeader, formatPrice, textButtonClass, toBirr } from "@/components/business/ui";
import { routeLanguage, translator } from "@/lib/i18n";
import { portalApi, unwrap } from "@/lib/business/session";
import { AddonForm } from "./AddonForm";

export default async function AddonsPage({
  params,
  searchParams,
}: PageProps<"/[lang]/business/o/[orgId]/services/addons">) {
  const { lang, orgId } = await params;
  const { edit } = (await searchParams) as { edit?: string };
  const language = routeLanguage(lang);
  const t = translator(language);
  const addons = unwrap(
    await (await portalApi(language)).GET("/v1/orgs/{orgId}/addons", { params: { path: { orgId } } }),
  ).items.filter((a) => a.status === "ACTIVE");
  const base = `/${language}/business/o/${orgId}/services`;
  const editing = addons.find((a) => a.id === edit);
  return (
    <>
      <PageHeader
        back={
          <Link href={base} className={textButtonClass}>
            ‹ {t("portal.menu.title")}
          </Link>
        }
        title={t("catalogue.addons.title")}
        subtitle={t("catalogue.addons.intro")}
      />
      {addons.length === 0 ? (
        <p className="bv-type-body text-fg-muted">{t("catalogue.addons.none")}</p>
      ) : (
        <ul className="divide-y divide-border border-y border-border">
          {addons.map((a) => (
            <li key={a.id}>
              <Link
                href={`${base}/addons?edit=${a.id}`}
                className="flex min-h-14 items-center justify-between gap-4 px-3 py-3 hover:bg-surface"
              >
                <span className="flex min-w-0 flex-col">
                  <span className="bv-type-body">{localized(a.name, language)}</span>
                  <span className="bv-type-caption bv-numeric text-fg-muted">
                    {formatPrice(a.priceMinor, a.currency, language)}
                    {a.durationMinutes > 0 ? ` · + ${formatDuration(a.durationMinutes, t)}` : ""}
                  </span>
                </span>
                <Chevron />
              </Link>
            </li>
          ))}
        </ul>
      )}
      <AddonForm
        language={language}
        orgId={orgId}
        closeHref={`${base}/addons`}
        addon={
          editing
            ? {
                id: editing.id,
                nameAm: editing.name.am ?? "",
                nameEn: editing.name.en ?? "",
                price: toBirr(editing.priceMinor, editing.currency),
                duration: editing.durationMinutes,
              }
            : undefined
        }
      />
    </>
  );
}
