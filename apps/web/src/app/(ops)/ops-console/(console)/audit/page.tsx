import {
  Cell,
  Empty,
  NextPage,
  PageTitle,
  Table,
  formatInstant,
  withParams,
} from "@/components/ops/ui";
import { staffApi, unwrap } from "@/lib/ops/session";
import { adminPath } from "@/lib/admin-path";

export default async function AuditPage({ searchParams }: PageProps<"/ops-console/audit">) {
  const { orgId, action, cursor } = (await searchParams) as {
    orgId?: string;
    action?: string;
    cursor?: string;
  };
  const result = unwrap(
    await (
      await staffApi()
    ).GET("/v1/admin/audit-log", { params: { query: { orgId, action, cursor } } }),
  );
  return (
    <>
      <PageTitle title="Audit log" subtitle="Who changed what, when and why. Newest first." />
      <form className="mb-4 flex flex-wrap gap-2">
        <input
          name="orgId"
          defaultValue={orgId}
          placeholder="Organization id"
          className="bv-type-body min-h-12 w-80 max-w-full rounded-lg border border-border-strong bg-surface-raised px-4 py-2 outline-none focus:border-primary focus:ring-1 focus:ring-primary"
        />
        <input
          name="action"
          defaultValue={action}
          placeholder="Action, e.g. verification_case.approve"
          className="bv-type-body min-h-12 w-80 max-w-full rounded-lg border border-border-strong bg-surface-raised px-4 py-2 outline-none focus:border-primary focus:ring-1 focus:ring-primary"
        />
        <button className="inline-flex min-h-12 items-center rounded-lg bg-brand-gradient px-5 font-semibold text-on-gradient hover:opacity-90">
          Filter
        </button>
      </form>
      {result.items.length === 0 ? (
        <Empty>No entries.</Empty>
      ) : (
        <Table head={["When", "Actor", "Action", "Target", "Change", "Reason"]}>
          {result.items.map((a) => (
            <tr key={a.id}>
              <Cell>{formatInstant(a.occurredAt)}</Cell>
              <Cell>
                {a.actorKind}
                <p className="bv-type-caption text-fg-muted">{a.actorUserId ?? ""}</p>
              </Cell>
              <Cell>
                <span className="font-mono">{a.action}</span>
              </Cell>
              <Cell>
                {a.targetType}
                <p className="bv-type-caption text-fg-muted">{a.targetId}</p>
              </Cell>
              <Cell>
                <code className="bv-type-caption break-all">
                  {a.before ? JSON.stringify(a.before) : ""}{" "}
                  {a.after ? `→ ${JSON.stringify(a.after)}` : ""}
                </code>
              </Cell>
              <Cell>{a.reason ?? ""}</Cell>
            </tr>
          ))}
        </Table>
      )}
      <NextPage
        href={
          result.page.nextCursor
            ? withParams(adminPath("/audit"), { orgId, action, cursor: result.page.nextCursor })
            : null
        }
      />
    </>
  );
}
