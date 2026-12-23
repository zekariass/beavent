import Link from "next/link";
import {
  Badge,
  Cell,
  Empty,
  NextPage,
  PageTitle,
  Table,
  formatInstant,
  tabClass,
  withParams,
} from "@/components/ops/ui";
import { staffApi, unwrap } from "@/lib/ops/session";
import { adminPath } from "@/lib/admin-path";

const statuses = ["OPEN", "AWAITING_INFO", "IN_REVIEW", "APPROVED", "REJECTED"];

export default async function VerificationQueuePage({
  searchParams,
}: PageProps<"/ops-console/verification">) {
  const { status, cursor } = (await searchParams) as { status?: string; cursor?: string };
  const queue = unwrap(
    await (
      await staffApi()
    ).GET("/v1/admin/verification-cases", { params: { query: { status, cursor } } }),
  );
  return (
    <>
      <PageTitle
        title="Verification queue"
        subtitle="Business (KYB) and owner identity (KYC) checks, oldest first."
      />
      <nav className="mb-6 flex flex-wrap gap-1 border-b border-border">
        <Link href={adminPath("/verification")} className={tabClass(!status)}>
          Waiting
        </Link>
        {statuses.map((s) => (
          <Link
            key={s}
            href={withParams(adminPath("/verification"), { status: s })}
            className={tabClass(status === s)}
          >
            {s}
          </Link>
        ))}
      </nav>
      {queue.items.length === 0 ? (
        <Empty>Nothing here.</Empty>
      ) : (
        <Table head={["Organization", "Subject", "Status", "Market", "Documents", "Submitted"]}>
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
              <Cell>{c.subject}</Cell>
              <Cell>
                <Badge status={c.status} />
              </Cell>
              <Cell>{c.marketCode}</Cell>
              <Cell>{c.documentCount}</Cell>
              <Cell>{formatInstant(c.createdAt)}</Cell>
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
