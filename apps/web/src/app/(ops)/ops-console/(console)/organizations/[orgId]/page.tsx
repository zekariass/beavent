import Link from "next/link";
import { Badge, Cell, Empty, PageTitle, Table } from "@/components/ops/ui";
import { Stamp } from "@/components/ops/Stamp";
import { codeText, stampText } from "@/lib/ops/format";
import { adminT } from "@/lib/ops/language";
import { hasStepUp, staffApi, unwrap } from "@/lib/ops/session";
import { ConfirmPanel } from "@/components/ops/ConfirmPanel";
import { CapabilityEditor } from "./CapabilityEditor";

/** The parts of Beavent an organization can be switched onto: what people choose when they sign up first. */
const CAPABILITIES = [
  "APPOINTMENTS",
  "EVENTS",
  "VENDOR",
  "CLASSES",
  "RESERVED_SEATING",
  "RETAIL",
  "ONLINE_STORE",
  "AT_HOME_SERVICES",
  "GIFT_CARDS",
  "MEMBERSHIPS",
  "PACKAGES",
  "LOYALTY",
  "MARKETING",
  "TEAM_PAY",
  "AI_CONCIERGE",
  "BOX_OFFICE",
  "PUBLIC_API",
];
import { adminPath } from "@/lib/admin-path";

export default async function OrganizationPage({
  params,
}: PageProps<"/ops-console/organizations/[orgId]">) {
  const { orgId } = await params;
  const { language, t } = await adminT();
  const api = await staffApi();
  const [found, me, confirmed] = await Promise.all([
    api.GET("/v1/admin/orgs/{orgId}", { params: { path: { orgId } } }),
    api.GET("/v1/admin/me"),
    hasStepUp(),
  ]);
  const view = unwrap(found);
  const canManage = unwrap(me).permissions.includes("admin.orgs.manage");
  const o = view.organization;
  return (
    <>
      <PageTitle
        title={o.displayName}
        subtitle={
          <>
            {o.slug} · {codeText(t, "orgKind", o.kind)} · {o.marketCode} ·{" "}
            <Badge status={o.status} /> <Badge status={o.verificationStatus} />
          </>
        }
      />
      <dl className="mb-8 flex flex-wrap gap-x-10 gap-y-4">
        {[
          [t("admin.org.owner"), view.owner ? `${view.owner.displayName ?? "—"}` : "—"],
          [t("admin.org.members"), String(view.memberCount)],
          [t("admin.org.locations"), String(view.locationCount)],
          [
            t("admin.org.capabilities"),
            view.capabilities.map((c) => codeText(t, "capability", c)).join(", ") || "—",
          ],
          [t("admin.org.created"), stampText(o.createdAt, language)],
        ].map(([label, value]) => (
          <div key={label} className="flex flex-col gap-0.5">
            <dt className="bv-type-caption text-fg-muted">{label}</dt>
            <dd className="bv-type-body font-semibold">{value}</dd>
          </div>
        ))}
      </dl>
      {canManage && (
        <section className="mb-8">
          <h2 className="bv-type-title2 mb-3">{t("admin.org.cap.title")}</h2>
          <p className="bv-type-body mb-4 max-w-3xl text-fg-muted">{t("admin.org.cap.hint")}</p>
          {confirmed ? (
            <CapabilityEditor
              orgId={orgId}
              current={view.capabilities}
              codes={[
                ...CAPABILITIES,
                ...view.capabilities.filter((c) => !CAPABILITIES.includes(c)),
              ]}
            />
          ) : (
            <ConfirmPanel what={t("admin.org.cap.stepUpWhat")} />
          )}
        </section>
      )}
      <h2 className="bv-type-title2 mb-3">{t("admin.org.legalEntities")}</h2>
      {view.legalEntities.length === 0 ? (
        <Empty>{t("admin.org.noneYet")}</Empty>
      ) : (
        <Table
          head={[
            t("admin.org.registeredName"),
            t("admin.org.country"),
            "TIN",
            t("admin.org.taxRegime"),
            t("admin.col.verification"),
          ]}
          stack
        >
          {view.legalEntities.map((e) => (
            <tr key={e.id}>
              <Cell>{e.registeredName}</Cell>
              <Cell label={t("admin.org.country")}>{e.countryCode}</Cell>
              <Cell label="TIN">{e.tin ?? "—"}</Cell>
              <Cell label={t("admin.org.taxRegime")}>{e.taxRegime}</Cell>
              <Cell label={t("admin.col.verification")}>
                <Badge status={e.verificationStatus} />
              </Cell>
            </tr>
          ))}
        </Table>
      )}
      <h2 className="bv-type-title2 mt-8 mb-3">{t("admin.org.cases")}</h2>
      {view.verificationCases.length === 0 ? (
        <Empty>{t("admin.org.noCases")}</Empty>
      ) : (
        <Table
          head={[
            t("admin.col.subject"),
            t("admin.col.status"),
            t("admin.col.submitted"),
            t("admin.org.decided"),
          ]}
          stack
        >
          {view.verificationCases.map((c) => (
            <tr key={c.id}>
              <Cell>
                <Link
                  href={adminPath(`/verification/${c.id}`)}
                  className="text-primary hover:underline"
                >
                  {c.subject}
                </Link>
              </Cell>
              <Cell label={t("admin.col.status")}>
                <Badge status={c.status} />
              </Cell>
              <Cell label={t("admin.col.submitted")}>
                <Stamp value={c.createdAt} language={language} />
              </Cell>
              <Cell label={t("admin.org.decided")}>
                <Stamp value={c.decidedAt} language={language} />
              </Cell>
            </tr>
          ))}
        </Table>
      )}
      <h2 className="bv-type-title2 mt-8 mb-3">
        {t("admin.org.recent")}{" "}
        <Link
          href={adminPath(`/audit?orgId=${orgId}`)}
          className="bv-type-label ms-3 text-primary hover:underline"
        >
          {t("admin.org.fullAudit")}
        </Link>
      </h2>
      {view.recentAudit.length === 0 ? (
        <Empty>{t("admin.org.noAudit")}</Empty>
      ) : (
        <Table
          head={[
            t("admin.col.when"),
            t("admin.col.who"),
            t("admin.col.action"),
            t("admin.col.reason"),
          ]}
          stack
        >
          {view.recentAudit.map((a) => (
            <tr key={a.id}>
              <Cell>
                <Stamp value={a.occurredAt} language={language} />
              </Cell>
              <Cell label={t("admin.col.who")}>{codeText(t, "actor", a.actorKind)}</Cell>
              <Cell label={t("admin.col.action")}>{a.action}</Cell>
              <Cell label={t("admin.col.reason")}>{a.reason ?? "—"}</Cell>
            </tr>
          ))}
        </Table>
      )}
    </>
  );
}
