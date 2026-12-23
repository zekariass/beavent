import Link from "next/link";
import { Badge, Cell, PageTitle, Table, formatInstant } from "@/components/ops/ui";
import { ConfirmPanel } from "@/components/ops/ConfirmPanel";
import { hasStepUp, staffApi, unwrap } from "@/lib/ops/session";
import { DecisionForm } from "./DecisionForm";
import { adminPath } from "@/lib/admin-path";

const OPEN = ["OPEN", "AWAITING_INFO", "IN_REVIEW"];

export default async function VerificationCasePage({
  params,
}: PageProps<"/ops-console/verification/[caseId]">) {
  const { caseId } = await params;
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
                {c.subject} · sent {formatInstant(c.createdAt)}
              </span>
              <Badge status={c.status} />
              <Link
                href={adminPath(`/organizations/${c.orgId}`)}
                className="bv-type-label-strong text-primary hover:underline"
              >
                Organization 360
              </Link>
            </span>
          </>
        }
      />
      {detail.legalEntity && (
        <p className="bv-type-body mb-6 flex flex-wrap items-center gap-x-2 gap-y-1">
          <span>
            Legal entity: {detail.legalEntity.registeredName} · {detail.legalEntity.countryCode} ·
            TIN {detail.legalEntity.tin ?? "—"} · {detail.legalEntity.taxRegime}
          </span>
          <Badge status={detail.legalEntity.verificationStatus} />
        </p>
      )}
      {!confirmed && <ConfirmPanel what="open documents or decide" />}
      <section className="mb-8 flex flex-col gap-3">
        <h2 className="bv-type-title2">Documents</h2>
        <Table head={["Type", "Status", "Expires", ""]}>
          {detail.documents.map((d) => (
            <tr key={d.id}>
              <Cell>{d.docType}</Cell>
              <Cell>
                <Badge status={d.status} />
              </Cell>
              <Cell>{d.expiresOn ?? "—"}</Cell>
              <Cell>
                {/* A plain link (no prefetch): every opening is audited. */}
                {confirmed && (
                  <a
                    href={adminPath(`/verification/${caseId}/documents/${d.id}`)}
                    target="_blank"
                    rel="noreferrer"
                    className="text-fg-muted hover:text-fg hover:underline"
                  >
                    Open (60 s link)
                  </a>
                )}
              </Cell>
            </tr>
          ))}
        </Table>
      </section>
      {c.decisionReason && (
        <p className="bv-type-body mb-6 text-fg-muted">Last reason: {c.decisionReason}</p>
      )}
      {OPEN.includes(c.status) && me.permissions.includes("admin.kyb.decide") && (
        <DecisionForm caseId={caseId} />
      )}
    </>
  );
}
