import Link from "next/link";
import { Blocked } from "@/components/vendors-console/Blocked";
import { PackageForm } from "@/components/vendors-console/PackageForm";
import { Notice, PageHeader, textButtonClass } from "@/components/business/ui";
import { portalApi } from "@/lib/business/session";
import { routeLanguage } from "@/lib/i18n";
import { mayOpen, vendorAccess } from "@/lib/vendors-console/access";
import { vendorFormat } from "@/lib/vendors-console/format";
import { archivePackage } from "../../../actions";

/** A new package (`/packages/new`) or an existing one: see `PackageForm`. */
export default async function PackagePage({
  params,
}: PageProps<"/[lang]/business/o/[orgId]/vendors/profile/packages/[packageId]">) {
  const { lang, orgId, packageId } = await params;
  const language = routeLanguage(lang);
  const f = vendorFormat(language);
  const { t } = f;
  const isNew = packageId === "new";
  const title = t(isNew ? "vendorConsole.packages.addTitle" : "vendorConsole.packages.editTitle");
  const access = await vendorAccess(language, orgId);
  if (!mayOpen(access, "manage")) return <Blocked language={language} title={title} />;
  const api = await portalApi(language);
  const [packages, profile] = await Promise.all([
    api.GET("/v1/orgs/{orgId}/vendor-packages", { params: { path: { orgId } } }),
    api.GET("/v1/orgs/{orgId}/vendor-profile", { params: { path: { orgId } } }),
  ]);
  if (!packages.data) throw new Error(`HTTP ${packages.response.status}`);
  if (!profile.data) throw new Error(`HTTP ${profile.response.status}`);
  const existing = isNew ? undefined : packages.data.items.find((p) => p.id === packageId);
  const back = (
    <Link href={`/${language}/business/o/${orgId}/vendors/profile`} className={textButtonClass}>
      ‹ {t("vendorConsole.profile.title")}
    </Link>
  );
  if (!isNew && !existing) {
    return (
      <>
        <PageHeader title={title} back={back} />
        <Notice tone="warning">{t("vendorsConsole.packages.notFound")}</Notice>
      </>
    );
  }
  return (
    <>
      <PageHeader
        title={title}
        back={back}
        subtitle={existing ? f.named(existing.name) : undefined}
      />
      {!profile.data.configured ? (
        <Notice tone="info">{t("vendorConsole.packages.saveFirst")}</Notice>
      ) : (
        <PackageForm
          language={language}
          orgId={orgId}
          existing={existing}
          categories={profile.data.categories.map((c) => ({
            code: c.code,
            label: f.named(c.name, c.code),
          }))}
          archive={existing ? archivePackage.bind(null, language, orgId, existing.id) : undefined}
        />
      )}
    </>
  );
}
