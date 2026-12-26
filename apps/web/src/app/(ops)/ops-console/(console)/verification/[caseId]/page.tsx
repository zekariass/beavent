import Link from "next/link";
import { Badge, Cell, PageTitle, Table } from "@/components/ops/ui";
import { ConfirmPanel } from "@/components/ops/ConfirmPanel";
import { adminT } from "@/lib/ops/language";
import { stampText } from "@/lib/ops/format";
import { hasStepUp, staffApi, unwrap } from "@/lib/ops/session";
import { DecisionForm } from "./DecisionForm";
import { adminPath } from "@/lib/admin-path";

const OPEN = ["OPEN", "AWAITING_INFO", "IN_REVIEW"];

export default async function VerificationCasePage({
  params,
}: PageProps<"/ops-console/verification/[caseId]">) {
  const { caseId } = await params;
  const { language, t } = await adminT();
  const api = await staffApi();
  const detail = unwrap(
    await api.GET("/v1/admin/verification-cases/{caseId}", { params: { path: { caseId } } }),
  );
  const me = unwrap(await api.GET("/v1/admin/me"));
  const c = detail.verificationCase;
  const confirmed = await hasStepUp();
  return (
    <>
      <PageTitle
        title={c.orgName}
        subtitle={
          <>
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>
                {t("admin.verification.sent", {
                  subject: c.subject,
                  when: stampText(c.createdAt, language),
                })}
              </span>
              <Badge status={c.status} />
              <Link
                href={adminPath(`/organizations/${c.orgId}`)}
                className="bv-type-label-strong text-primary hover:underline"
              >
                {t("admin.verification.org360")}
              </Link>
            </span>
          </>
        }
      />
      {detail.legalEntity && (
        <p className="bv-type-body mb-6 flex flex-wrap items-center gap-x-2 gap-y-1">
          <span>
            {t("admin.verification.legal", {
              name: detail.legalEntity.registeredName,
              country: detail.legalEntity.countryCode,
              tin: detail.legalEntity.tin ?? "—",
              regime: detail.legalEntity.taxRegime,
            })}
          </span>
          <Badge status={detail.legalEntity.verificationStatus} />
        </p>
      )}
      {!confirmed && <ConfirmPanel what={t("admin.verification.stepUpWhat")} />}
      <section className="mb-8 flex flex-col gap-3">
        <h2 className="bv-type-title2">{t("admin.col.documents")}</h2>
        <Table
          head={[t("admin.col.type"), t("admin.col.status"), t("admin.col.expires"), ""]}
          stack
        >
          {detail.documents.map((d) => (
            <tr key={d.id}>
              <Cell>{d.docType}</Cell>
              <Cell label={t("admin.col.status")}>
                <Badge status={d.status} />
              </Cell>
              <Cell label={t("admin.col.expires")}>{d.expiresOn ?? "—"}</Cell>
              <Cell>
                {/* A plain link (no prefetch): every opening is audited. */}
                {confirmed && (
                  <a
                    href={adminPath(`/verification/${caseId}/documents/${d.id}`)}
                    target="_blank"
                    rel="noreferrer"
                    className="text-fg-muted hover:text-fg hover:underline"
                  >
                    {t("admin.verification.openDoc")}
                  </a>
                )}
              </Cell>
            </tr>
          ))}
        </Table>
      </section>
      {c.decisionReason && (
        <p className="bv-type-body mb-6 text-fg-muted">
          {t("admin.verification.lastReason", { reason: c.decisionReason })}
        </p>
      )}
      {OPEN.includes(c.status) && me.permissions.includes("admin.kyb.decide") && (
        <DecisionForm caseId={caseId} />
      )}
    </>
  );
}
