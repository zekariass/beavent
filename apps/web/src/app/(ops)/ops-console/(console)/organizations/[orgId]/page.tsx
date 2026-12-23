import Link from "next/link";
import { Badge, Cell, Empty, PageTitle, Table, formatInstant } from "@/components/ops/ui";
import { staffApi, unwrap } from "@/lib/ops/session";
import { adminPath } from "@/lib/admin-path";

export default async function OrganizationPage({
  params,
}: PageProps<"/ops-console/organizations/[orgId]">) {
  const { orgId } = await params;
  const view = unwrap(
    await (await staffApi()).GET("/v1/admin/orgs/{orgId}", { params: { path: { orgId } } }),
  );
  const o = view.organization;
  return (
    <>
      <PageTitle
        title={o.displayName}
        subtitle={
          <>
            {o.slug} · {o.kind} · {o.marketCode} · <Badge status={o.status} />{" "}
            <Badge status={o.verificationStatus} />
          </>
        }
      />
      <dl className="mb-8 flex flex-wrap gap-x-10 gap-y-4">
        {[
          ["Owner", view.owner ? `${view.owner.displayName ?? "—"}` : "—"],
          ["Team members", String(view.memberCount)],
          ["Locations", String(view.locationCount)],
          ["Capabilities", view.capabilities.join(", ") || "—"],
          ["Created", formatInstant(o.createdAt)],
        ].map(([label, value]) => (
          <div key={label} className="flex flex-col gap-0.5">
            <dt className="bv-type-caption text-fg-muted">{label}</dt>
            <dd className="bv-type-body font-semibold">{value}</dd>
          </div>
        ))}
      </dl>
      <h2 className="bv-type-title2 mb-3">Legal entities</h2>
      {view.legalEntities.length === 0 ? (
        <Empty>None yet.</Empty>
      ) : (
        <Table head={["Registered name", "Country", "TIN", "Tax regime", "Verification"]}>
          {view.legalEntities.map((e) => (
            <tr key={e.id}>
              <Cell>{e.registeredName}</Cell>
              <Cell>{e.countryCode}</Cell>
              <Cell>{e.tin ?? "—"}</Cell>
              <Cell>{e.taxRegime}</Cell>
              <Cell>
                <Badge status={e.verificationStatus} />
              </Cell>
            </tr>
          ))}
        </Table>
      )}
      <h2 className="bv-type-title2 mt-8 mb-3">Verification cases</h2>
      {view.verificationCases.length === 0 ? (
        <Empty>None submitted.</Empty>
      ) : (
        <Table head={["Subject", "Status", "Submitted", "Decided"]}>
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
              <Cell>
                <Badge status={c.status} />
              </Cell>
              <Cell>{formatInstant(c.createdAt)}</Cell>
              <Cell>{formatInstant(c.decidedAt)}</Cell>
            </tr>
          ))}
        </Table>
      )}
      <h2 className="bv-type-title2 mt-8 mb-3">
        Recent activity{" "}
        <Link
          href={adminPath(`/audit?orgId=${orgId}`)}
          className="bv-type-label ms-3 text-primary hover:underline"
        >
          full audit log
        </Link>
      </h2>
      {view.recentAudit.length === 0 ? (
        <Empty>No audit entries visible to you.</Empty>
      ) : (
        <Table head={["When", "Who", "Action", "Reason"]}>
          {view.recentAudit.map((a) => (
            <tr key={a.id}>
              <Cell>{formatInstant(a.occurredAt)}</Cell>
              <Cell>{a.actorKind}</Cell>
              <Cell>{a.action}</Cell>
              <Cell>{a.reason ?? ""}</Cell>
            </tr>
          ))}
        </Table>
      )}
    </>
  );
}
