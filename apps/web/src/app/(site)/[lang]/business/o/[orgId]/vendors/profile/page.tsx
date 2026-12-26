import Link from "next/link";
import { localized } from "@beavent/i18n";
import { Blocked } from "@/components/vendors-console/Blocked";
import { ProfileForm } from "@/components/vendors-console/ProfileForm";
import {
  CheckRow,
  Chevron,
  Notice,
  PageHeader,
  Section,
  StatusLabel,
  listClass,
  rowLinkClass,
  secondaryButtonLargeClass,
  textButtonClass,
} from "@/components/business/ui";
import { portalApi } from "@/lib/business/session";
import { routeLanguage } from "@/lib/i18n";
import { mayOpen, vendorAccess } from "@/lib/vendors-console/access";
import { vendorFormat } from "@/lib/vendors-console/format";

/**
 * Profile and packages (`vendor.manage`): what a customer sees of the business and what is still missing before it can be
 * listed, the settings (categories, base place, capacity, usual terms) and the packages, a row each, one to add.
 */
export default async function VendorProfilePage({
  params,
  searchParams,
}: PageProps<"/[lang]/business/o/[orgId]/vendors/profile">) {
  const { lang, orgId } = await params;
  const query = await searchParams;
  const language = routeLanguage(lang);
  const f = vendorFormat(language);
  const { t } = f;
  const title = t("vendorConsole.profile.title");
  const access = await vendorAccess(language, orgId);
  if (!mayOpen(access, "manage")) return <Blocked language={language} title={title} />;
  const api = await portalApi(language);
  const [profile, categories, locations, packages, org, gallery] = await Promise.all([
    api.GET("/v1/orgs/{orgId}/vendor-profile", { params: { path: { orgId } } }),
    api.GET("/v1/public/vendor-categories"),
    api.GET("/v1/orgs/{orgId}/locations", { params: { path: { orgId }, query: { limit: 100 } } }),
    api.GET("/v1/orgs/{orgId}/vendor-packages", { params: { path: { orgId } } }),
    api.GET("/v1/orgs/{orgId}", { params: { path: { orgId } } }),
    api.GET("/v1/orgs/{orgId}/gallery", { params: { path: { orgId } } }),
  ]);
  if (!profile.data) throw new Error(`HTTP ${profile.response.status}`);
  if (!categories.data) throw new Error(`HTTP ${categories.response.status}`);
  const settings = profile.data;
  const places = (locations.data?.items ?? [])
    .filter((l) => l.status === "ACTIVE")
    .map((l) => ({
      id: l.id,
      label: [l.name, l.address.landmark ?? l.address.addressLine].filter(Boolean).join(" \u00B7 "),
    }));
  const items = packages.data?.items ?? [];
  const active = items.filter((p) => p.status === "ACTIVE");
  const base = `/${language}/business/o/${orgId}`;
  const hasAbout = Object.values(org.data?.descriptionI18n ?? {}).some((v) => v.trim() !== "");
  const photos = gallery.data?.items.length ?? 0;
  const step = (done: boolean, label: string, href: string, action: string) => (
    <CheckRow
      key={href}
      done={done}
      trailing={
        <Link href={href} className={textButtonClass}>
          {action}
        </Link>
      }
    >
      {label}
      <span className="sr-only">
        {" "}
        {done ? t("portal.marketplace.met") : t("portal.marketplace.missing")}
      </span>
    </CheckRow>
  );
  return (
    <>
      <PageHeader title={title} subtitle={t("vendorsConsole.profile.subtitle")} />
      {query.saved === "package" ? (
        <Notice tone="success">{t("vendorConsole.packages.saved")}</Notice>
      ) : null}
      {!settings.capabilityEnabled ? (
        <Notice tone="warning">{t("vendorConsole.profile.notEnabled")}</Notice>
      ) : null}

      <Section title={t("vendorsConsole.profile.pageTitle")}>
        <p className="bv-type-body max-w-160 text-fg-muted">
          {t("vendorsConsole.profile.pageHint")}
        </p>
        <ul className={`${listClass} max-w-160`}>
          {step(
            settings.configured,
            t("vendorsConsole.profile.step.settings"),
            "#settings",
            t("vendorsConsole.profile.open"),
          )}
          {step(
            active.length > 0,
            t("vendorsConsole.profile.step.package"),
            `${base}/vendors/profile/packages/new`,
            t("vendorConsole.packages.add"),
          )}
          {step(
            Boolean(org.data?.coverFileId),
            t("vendorsConsole.profile.step.cover"),
            `${base}/vendors/profile/pictures`,
            t("vendorsConsole.profile.change"),
          )}
          {step(
            hasAbout,
            t("vendorsConsole.profile.step.about"),
            `${base}/settings`,
            t("vendorsConsole.profile.change"),
          )}
          {step(
            settings.marketplaceStatus === "LISTED",
            t("vendorsConsole.profile.step.listed"),
            `${base}/marketplace`,
            t("vendorsConsole.profile.open"),
          )}
        </ul>
        <p className="bv-type-caption max-w-160 text-fg-muted">
          {t("vendorsConsole.profile.photos", { count: photos })}{" "}
          <Link
            href={`${base}/vendors/profile/pictures`}
            className="font-semibold text-primary hover:underline"
          >
            {t("vendorsConsole.profile.pictures")}
          </Link>
        </p>
      </Section>

      <section id="settings" className="flex scroll-mt-8 flex-col gap-4">
        <h2 className="sr-only">{t("vendorsConsole.profile.settings")}</h2>
        {!settings.configured && settings.capabilityEnabled ? (
          <Notice tone="info">{t("vendorConsole.profile.setup")}</Notice>
        ) : null}
        <ProfileForm
          language={language}
          orgId={orgId}
          profile={settings}
          categories={categories.data.items.map((c) => ({
            code: c.code,
            label: f.named(c.name, c.code),
          }))}
          locations={places}
        />
      </section>

      <Section title={t("vendorConsole.packages.title")}>
        {settings.configured ? (
          <>
            {items.length === 0 ? (
              <p className="bv-type-body max-w-160 text-fg-muted">
                {t("vendorsConsole.packages.empty")}
              </p>
            ) : (
              <ul className={`${listClass} max-w-160`}>
                {items.map((p) => (
                  <li key={p.id}>
                    <Link
                      href={`${base}/vendors/profile/packages/${p.id}`}
                      className={rowLinkClass}
                    >
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="bv-type-body font-semibold">{f.named(p.name)}</span>
                        <span className="bv-type-caption text-fg-muted">
                          {f.money(p.price)} {f.perUnit(p.pricing)}
                          {" \u00B7 "}
                          {localized(
                            categories.data?.items.find((c) => c.code === p.categoryCode)?.name,
                            language,
                          ) || p.categoryCode}
                        </span>
                      </span>
                      {p.status === "ARCHIVED" ? (
                        <StatusLabel tone="neutral">
                          {t("vendorConsole.packages.archived")}
                        </StatusLabel>
                      ) : null}
                      <Chevron />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            <Link
              href={`${base}/vendors/profile/packages/new`}
              className={`${secondaryButtonLargeClass} self-start`}
            >
              {t("vendorConsole.packages.add")}
            </Link>
          </>
        ) : (
          <p className="bv-type-body max-w-160 text-fg-muted">
            {t("vendorConsole.packages.saveFirst")}
          </p>
        )}
      </Section>
    </>
  );
}
