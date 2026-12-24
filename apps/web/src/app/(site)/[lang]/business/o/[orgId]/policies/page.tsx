import { routeLanguage, translator } from "@/lib/i18n";
import { portalApi, unwrap } from "@/lib/business/session";
import { formatDuration, localized } from "@beavent/i18n";
import { PageHeader, listClass } from "@/components/business/ui";
import { DeletePolicy } from "./DeletePolicy";
import { PolicyForm } from "./PolicyForm";

export default async function PoliciesPage({
  params,
}: PageProps<"/[lang]/business/o/[orgId]/policies">) {
  const { lang, orgId } = await params;
  const language = routeLanguage(lang);
  const t = translator(language);
  const policy = unwrap(
    await (
      await portalApi(language)
    ).GET("/v1/orgs/{orgId}/booking-policies/effective", { params: { path: { orgId } } }),
  );
  const api = await portalApi(language);
  // Rules for one location or service sit on top of the organization's own.
  const [policies, locations, services] = await Promise.all([
    api.GET("/v1/orgs/{orgId}/booking-policies", { params: { path: { orgId } } }).then(unwrap),
    api
      .GET("/v1/orgs/{orgId}/locations", { params: { path: { orgId }, query: { limit: 100 } } })
      .then(unwrap),
    api
      .GET("/v1/orgs/{orgId}/services", { params: { path: { orgId }, query: { limit: 100 } } })
      .then(unwrap),
  ]);
  const places = new Map(locations.items.map((l) => [l.id, l.name]));
  const menu = new Map(services.items.map((s) => [s.id, localized(s.name, language)]));
  const specific = policies.items.filter(
    (p) => p.id && ["LOCATION", "SERVICE", "SERVICE_AND_LOCATION"].includes(p.scope),
  );
  const keys = [
    "notice",
    "horizon",
    "slot",
    "approval",
    "payAtVenue",
    "deposit",
    "depositNone",
    "depositPercent",
    "depositFixed",
    "depositFull",
    "cancellation",
    "lateFee",
    "noShowFee",
    "save",
    "sectionBook",
    "sectionDeposit",
    "sectionCancel",
  ] as const;
  return (
    <>
      <PageHeader title={t("portal.policies.title")} subtitle={t("portal.policies.intro")} />
      <PolicyForm
        language={language}
        orgId={orgId}
        values={{
          minNoticeMinutes: policy.minNoticeMinutes,
          maxAdvanceDays: policy.maxAdvanceDays,
          slotIntervalMinutes: policy.slotIntervalMinutes,
          requiresApproval: policy.requiresApproval,
          allowPayAtVenue: policy.allowPayAtVenue,
          depositMode: policy.deposit.mode,
          depositPercent: policy.deposit.percent ?? 0,
          depositFixedBirr: (policy.deposit.fixedMinor ?? 0) / 100,
          cancellationHours: Math.round(policy.cancellationWindowMinutes / 60),
          lateCancelFeePercent: policy.lateCancelFeePercent,
          noShowFeePercent: policy.noShowFeePercent,
        }}
        labels={Object.fromEntries(
          keys.map((k) => [k, t(`portal.policies.${k}` as "portal.policies.save")]),
        )}
      />
      {specific.length > 0 ? (
        <section className="flex flex-col gap-3">
          <h2 className="bv-type-title1">{t("catalogue.policies.title")}</h2>
          <p className="bv-type-body text-fg-muted">{t("catalogue.policies.intro")}</p>
          <ul className={listClass}>
            {specific.map((p) => {
              const scope = p.scope as "LOCATION" | "SERVICE" | "SERVICE_AND_LOCATION";
              return (
                <li
                  key={p.id}
                  className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-3 py-3"
                >
                  <span className="flex min-w-0 flex-col">
                    <span className="bv-type-body">
                      {t(`catalogue.policies.scope.${scope}`, {
                        location: p.locationId ? (places.get(p.locationId) ?? "") : "",
                        service: p.serviceId ? (menu.get(p.serviceId) ?? "") : "",
                      })}
                    </span>
                    <span className="bv-type-caption text-fg-muted">
                      {t("catalogue.policies.summary", {
                        days: p.maxAdvanceDays,
                        notice: formatDuration(p.minNoticeMinutes, t),
                      })}
                    </span>
                  </span>
                  <DeletePolicy language={language} orgId={orgId} policyId={p.id!} />
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </>
  );
}
