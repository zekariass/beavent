import { Cell, Empty, NextPage, PageTitle, Table, withParams } from "@/components/ops/ui";
import { Stamp } from "@/components/ops/Stamp";
import { codeText } from "@/lib/ops/format";
import { adminT } from "@/lib/ops/language";
import { staffApi, unwrap } from "@/lib/ops/session";
import { adminPath } from "@/lib/admin-path";

export default async function AuditPage({ searchParams }: PageProps<"/ops-console/audit">) {
  const { language, t } = await adminT();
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
      <PageTitle title={t("admin.nav.audit")} subtitle={t("admin.auditLog.subtitle")} />
      <form className="mb-4 flex flex-wrap gap-2">
        <input
          name="orgId"
          defaultValue={orgId}
          placeholder={t("admin.auditLog.orgPlaceholder")}
          className="bv-type-body min-h-12 w-80 max-w-full rounded-lg border border-border-strong bg-surface-raised px-4 py-2 outline-none focus:border-primary focus:ring-1 focus:ring-primary"
        />
        <input
          name="action"
          defaultValue={action}
          placeholder={t("admin.auditLog.actionPlaceholder")}
          className="bv-type-body min-h-12 w-80 max-w-full rounded-lg border border-border-strong bg-surface-raised px-4 py-2 outline-none focus:border-primary focus:ring-1 focus:ring-primary"
        />
        <button className="inline-flex min-h-12 items-center rounded-lg bg-brand-gradient px-5 font-semibold text-on-gradient hover:opacity-90">
          {t("admin.auditLog.filter")}
        </button>
      </form>
      {result.items.length === 0 ? (
        <Empty>{t("admin.auditLog.none")}</Empty>
      ) : (
        <Table
          head={[
            t("admin.col.when"),
            t("admin.col.actor"),
            t("admin.col.action"),
            t("admin.col.target"),
            t("admin.col.change"),
            t("admin.col.reason"),
          ]}
        >
          {result.items.map((a) => (
            <tr key={a.id}>
              <Cell>
                <Stamp value={a.occurredAt} language={language} />
              </Cell>
              <Cell>
                {codeText(t, "actor", a.actorKind)}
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
