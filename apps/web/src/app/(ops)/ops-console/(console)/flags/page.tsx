import { ConfirmPanel } from "@/components/ops/ConfirmPanel";
import { Stamp } from "@/components/ops/Stamp";
import { Empty, PageTitle } from "@/components/ops/ui";
import { adminT, confirmText } from "@/lib/ops/language";
import { hasStepUp, staffApi, unwrap } from "@/lib/ops/session";
import { FlagToggle } from "./FlagToggle";

/** Feature flags (Figma A-18): one row and one switch per flag; changing one needs a fresh code and a reason. */
export default async function FlagsPage() {
  const { language, t } = await adminT();
  const api = await staffApi();
  const flags = unwrap(await api.GET("/v1/admin/feature-flags"));
  const me = unwrap(await api.GET("/v1/admin/me"));
  const canEdit = me.permissions.includes("admin.markets.manage");
  const confirmed = await hasStepUp();
  const state = (on: boolean) => t(on ? "admin.flags.on" : "admin.flags.off");
  return (
    <>
      <PageTitle title={t("admin.flags.title")} subtitle={t("admin.flags.subtitle")} />
      {flags.items.length === 0 ? (
        <Empty>{t("admin.flags.empty")}</Empty>
      ) : (
        <ul className="mb-8 max-w-3xl divide-y divide-border border-b border-border">
          {flags.items.map((f) => {
            const label = f.description || f.code;
            return (
              <li key={f.code} className="flex items-center justify-between gap-6 py-4">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <p className="bv-type-body font-semibold">{label}</p>
                  <p className="bv-type-caption text-fg-muted">
                    <span className="font-mono">{f.code}</span> ·{" "}
                    {t("admin.flags.default", { state: state(f.defaultEnabled) })}
                    {f.overrides.map((o) => (
                      <span key={`${o.marketCode}${o.orgId}${o.userId}`}>
                        {" · "}
                        {t("admin.flags.override", {
                          who: o.marketCode ?? o.orgId ?? o.userId ?? "",
                          state: state(o.enabled),
                        })}
                      </span>
                    ))}
                  </p>
                  {f.updatedAt && (
                    <p className="bv-type-caption text-fg-muted">
                      {t("admin.flags.updated", { date: "" })}
                      <Stamp value={f.updatedAt} language={language} />
                    </p>
                  )}
                </div>
                <FlagToggle
                  code={f.code}
                  label={label}
                  enabled={f.defaultEnabled}
                  disabled={!canEdit || !confirmed}
                  text={{
                    title: t(f.defaultEnabled ? "admin.flags.turnOff" : "admin.flags.turnOn", {
                      flag: label,
                    }),
                    reason: t("admin.flags.reason"),
                    save: t("admin.flags.save"),
                    cancel: t("admin.cancel"),
                  }}
                />
              </li>
            );
          })}
        </ul>
      )}
      {canEdit && !confirmed && (
        <ConfirmPanel what="" text={confirmText(t, t("admin.flags.confirmWhat"))} />
      )}
    </>
  );
}
