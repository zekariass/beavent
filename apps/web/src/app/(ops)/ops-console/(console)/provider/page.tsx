import { ConfirmPanel } from "@/components/ops/ConfirmPanel";
import type { MessageKey } from "@beavent/i18n";
import { Badge, PageTitle, Pill } from "@/components/ops/ui";
import { stampText } from "@/lib/ops/format";
import { adminT } from "@/lib/ops/language";
import { hasStepUp, staffApi, unwrap } from "@/lib/ops/session";
import { GoLiveForm, SuspendForm } from "./ProviderForms";

/** The active payment provider: what stands between it and going live, and the switch (plan 3.9). */
export default async function ProviderPage() {
  const { language, t } = await adminT();
  const api = await staffApi();
  const [certification, me, confirmed] = await Promise.all([
    api.GET("/v1/admin/payment-provider"),
    api.GET("/v1/admin/me"),
    hasStepUp(),
  ]);
  const c = unwrap(certification);
  const canAct = unwrap(me).permissions.includes("admin.reconciliation");
  return (
    <>
      <PageTitle
        title={t("admin.provider.title", { provider: c.provider })}
        subtitle={t("admin.provider.subtitle")}
      />
      <p className="mb-4 flex flex-wrap items-center gap-3">
        <Badge status={c.status} />
        {c.verifiedAt && (
          <span className="bv-type-caption text-fg-muted">
            {t("admin.provider.verified", { when: stampText(c.verifiedAt, language) })}
          </span>
        )}
      </p>
      <ul className="mb-8 divide-y divide-border rounded-lg border border-border">
        {c.checks.map((check) => (
          <li
            key={check.code}
            className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
          >
            <span>
              <span className="bv-type-body font-semibold">
                {t(`admin.provider.check.${check.code}` as MessageKey) ===
                `admin.provider.check.${check.code}`
                  ? check.code
                  : t(`admin.provider.check.${check.code}` as MessageKey)}
              </span>
              <span className="bv-type-caption block text-fg-muted">{check.detail}</span>
            </span>
            <Pill tone={check.passed ? "green" : "amber"}>
              {check.passed ? t("admin.provider.done") : t("admin.provider.notYet")}
            </Pill>
          </li>
        ))}
      </ul>
      {canAct && !confirmed && <ConfirmPanel what={t("admin.provider.stepUpWhat")} />}
      {canAct && confirmed && (
        <div className="flex flex-col gap-8">
          {c.status !== "LIVE" && c.ready && (
            <section className="flex flex-col gap-3">
              <h2 className="bv-type-title2">{t("admin.provider.goLive")}</h2>
              <GoLiveForm />
            </section>
          )}
          {c.status !== "SUSPENDED" && (
            <section className="flex flex-col gap-3">
              <h2 className="bv-type-title2">{t("admin.provider.suspend")}</h2>
              <SuspendForm />
            </section>
          )}
        </div>
      )}
    </>
  );
}
