import Link from "next/link";
import {
  Badge,
  Cell,
  Empty,
  NextPage,
  PageTitle,
  Table,
  tabClass,
  withParams,
} from "@/components/ops/ui";
import { Stamp } from "@/components/ops/Stamp";
import { adminT } from "@/lib/ops/language";
import { staffApi, unwrap } from "@/lib/ops/session";
import { statusText } from "@/lib/ops/format";
import { adminPath } from "@/lib/admin-path";

const statuses = ["OPEN", "AWAITING_INFO", "IN_REVIEW", "APPROVED", "REJECTED"];

export default async function VerificationQueuePage({
  searchParams,
}: PageProps<"/ops-console/verification">) {
  const { language, t } = await adminT();
  const { status, cursor } = (await searchParams) as { status?: string; cursor?: string };
  const queue = unwrap(
    await (
      await staffApi()
    ).GET("/v1/admin/verification-cases", { params: { query: { status, cursor } } }),
  );
  return (
    <>
      <PageTitle title={t("admin.nav.verification")} subtitle={t("admin.verification.subtitle")} />
      <nav className="mb-6 flex flex-wrap gap-1 border-b border-border">
        <Link href={adminPath("/verification")} className={tabClass(!status)}>
          {t("admin.verification.waiting")}
        </Link>
        {statuses.map((s) => (
          <Link
            key={s}
            href={withParams(adminPath("/verification"), { status: s })}
            className={tabClass(status === s)}
          >
            {statusText(t, s)}
          </Link>
        ))}
      </nav>
      {queue.items.length === 0 ? (
        <Empty>{t("admin.empty.nothing")}</Empty>
      ) : (
        <Table
          head={[
            t("admin.col.organization"),
            t("admin.col.subject"),
            t("admin.col.status"),
            t("admin.col.market"),
            t("admin.col.documents"),
            t("admin.col.submitted"),
          ]}
          stack
        >
          {queue.items.map((c) => (
            <tr key={c.id}>
              <Cell>
                <Link
                  href={adminPath(`/verification/${c.id}`)}
                  className="font-semibold text-primary hover:underline"
                >
                  {c.orgName}
                </Link>
              </Cell>
              <Cell label={t("admin.col.subject")}>{c.subject}</Cell>
              <Cell label={t("admin.col.status")}>
                <Badge status={c.status} />
              </Cell>
              <Cell label={t("admin.col.market")}>{c.marketCode}</Cell>
              <Cell label={t("admin.col.documents")}>{c.documentCount}</Cell>
              <Cell label={t("admin.col.submitted")}>
                <Stamp value={c.createdAt} language={language} />
              </Cell>
            </tr>
          ))}
        </Table>
      )}
      <NextPage
        href={
          queue.page.nextCursor
            ? withParams(adminPath("/verification"), { status, cursor: queue.page.nextCursor })
            : null
        }
      />
    </>
  );
}
