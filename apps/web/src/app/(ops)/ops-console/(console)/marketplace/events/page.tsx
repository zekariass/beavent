import Link from "next/link";
import { EventDecisionForm } from "./EventDecisionForm";
import { Stamp } from "@/components/ops/Stamp";
import { Cell, Empty, NextPage, PageTitle, Table, tabClass, withParams } from "@/components/ops/ui";
import { adminPath } from "@/lib/admin-path";
import { adminT } from "@/lib/ops/language";
import { staffApi, unwrap } from "@/lib/ops/session";

const PERMISSION = "admin.moderation";

/**
 * Events to review (A-23): what organizers sent in for approval (and what staff sent back). The queue is the API's
 * `GET /v1/admin/events`; a decision needs a reason that is kept in the audit log and shown to the organizer.
 */
export default async function EventReviewPage({
  searchParams,
}: PageProps<"/ops-console/marketplace/events">) {
  const { status, cursor } = (await searchParams) as { status?: string; cursor?: string };
  const { language, t } = await adminT();
  const current = status === "DRAFT" ? "DRAFT" : "PENDING_REVIEW";
  const api = await staffApi();
  const me = unwrap(await api.GET("/v1/admin/me"));
  const title = t("admin.events.title");
  if (!me.permissions.includes(PERMISSION)) {
    return (
      <>
        <PageTitle title={title} />
        <Empty>{t("admin.noAccess", { permission: PERMISSION })}</Empty>
      </>
    );
  }
  const queue = unwrap(
    await api.GET("/v1/admin/events", { params: { query: { status: current, cursor } } }),
  );
  const tabs = [
    ["PENDING_REVIEW", t("admin.events.tab.waiting")],
    ["DRAFT", t("admin.events.tab.sentBack")],
  ] as const;
  const text = {
    approve: t("admin.events.approve"),
    sendBack: t("admin.events.sendBack"),
    title: t("admin.events.dialogTitle"),
    reason: t("admin.events.reason"),
    hint: t("admin.events.reasonHint"),
    cancel: t("admin.cancel"),
    save: t("admin.events.save"),
  };
  return (
    <>
      <PageTitle title={title} subtitle={t("admin.events.subtitle")} />
      <nav
        aria-label={t("admin.events.scope.events")}
        className="mb-6 flex flex-wrap gap-x-6 border-b border-border"
      >
        <Link href={adminPath("/marketplace")} className={tabClass(false)}>
          {t("admin.events.scope.businesses")}
        </Link>
        <span className="flex gap-1">
          {tabs.map(([value, label]) => (
            <Link
              key={value}
              href={withParams(adminPath("/marketplace/events"), { status: value })}
              aria-current={current === value ? "page" : undefined}
              className={tabClass(current === value)}
            >
              {label}
            </Link>
          ))}
        </span>
      </nav>
      {queue.items.length === 0 ? (
        <Empty>{t("admin.events.empty")}</Empty>
      ) : (
        <div className="flex flex-col gap-6">
          <Table
            head={[
              t("admin.events.col.event"),
              t("admin.events.col.organizer"),
              t("admin.events.col.when"),
              t("admin.events.col.sent"),
              ...(current === "DRAFT" ? [t("admin.events.col.note")] : []),
              "",
            ]}
            stack
          >
            {queue.items.map((e) => (
              <tr key={e.id}>
                <Cell>{e.title ?? t("admin.events.untitled")}</Cell>
                <Cell label={t("admin.events.col.organizer")}>
                  <Link
                    href={adminPath(`/organizations/${e.orgId}`)}
                    className="text-fg-muted hover:underline"
                  >
                    {e.organizer}
                  </Link>
                </Cell>
                <Cell label={t("admin.events.col.when")}>
                  <Stamp value={e.startsAt} language={language} />
                </Cell>
                <Cell label={t("admin.events.col.sent")}>
                  <Stamp value={e.submittedAt} language={language} />
                </Cell>
                {current === "DRAFT" ? (
                  <Cell label={t("admin.events.col.note")}>{e.reviewNote ?? "—"}</Cell>
                ) : null}
                <Cell>
                  {current === "PENDING_REVIEW" ? (
                    <EventDecisionForm eventId={e.id} text={text} />
                  ) : null}
                </Cell>
              </tr>
            ))}
          </Table>
        </div>
      )}
      <NextPage
        href={
          queue.page.nextCursor
            ? withParams(adminPath("/marketplace/events"), {
                status: current,
                cursor: queue.page.nextCursor,
              })
            : null
        }
      />
    </>
  );
}
