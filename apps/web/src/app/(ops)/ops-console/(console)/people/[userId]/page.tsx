import Link from "next/link";
import type { MessageKey } from "@beavent/i18n";
import { ActionDialog, ReasonField } from "@/components/ops/ActionDialog";
import { ConfirmPanel } from "@/components/ops/ConfirmPanel";
import { Stamp } from "@/components/ops/Stamp";
import { Badge, Empty, PageTitle } from "@/components/ops/ui";
import { adminPath } from "@/lib/admin-path";
import { adminT, confirmText } from "@/lib/ops/language";
import { PEOPLE_PERMISSIONS } from "@/lib/ops/people";
import { hasStepUp, staffApi, unwrap } from "@/lib/ops/session";
import { endSessions, restore, suspend } from "./actions";

const MANAGE = "admin.users.manage";
const AUDIT = "admin.audit.view";

/** What an audit entry about a person is called; anything else is shown as its code. */
const AUDIT_ACTIONS: Record<string, MessageKey> = {
  "admin.user_viewed": "admin.audit.user_viewed",
  "user.sessions_ended_by_staff": "admin.audit.sessions_ended",
  "user.suspended": "admin.audit.suspended",
  "user.restored": "admin.audit.restored",
};

/** One person for support: who they are (masked), what staff may do to the account, and what was done. */
export default async function PersonPage({
  params,
  searchParams,
}: PageProps<"/ops-console/people/[userId]">) {
  const { userId } = await params;
  const { done } = (await searchParams) as { done?: string };
  const { language, t } = await adminT();
  const api = await staffApi();
  const me = unwrap(await api.GET("/v1/admin/me"));
  if (!PEOPLE_PERMISSIONS.some((p) => me.permissions.includes(p))) {
    return (
      <>
        <PageTitle title={t("admin.people.title")} />
        <Empty>{t("admin.noAccess", { permission: PEOPLE_PERMISSIONS.join(" / ") })}</Empty>
      </>
    );
  }
  const canAct = me.permissions.includes(MANAGE);
  const canAudit = me.permissions.includes(AUDIT);
  const [found, stepUp, audit] = await Promise.all([
    // The lookup by id is the person's page: it is audited like any other look at a person.
    api.GET("/v1/admin/users", { params: { query: { q: userId } } }),
    hasStepUp(),
    canAudit
      ? api.GET("/v1/admin/audit-log", { params: { query: { targetId: userId, limit: 20 } } })
      : null,
  ]);
  const person = unwrap(found).items.find((u) => u.id === userId);
  const back = (
    <p className="mb-2 bv-type-body">
      <Link
        href={adminPath("/people")}
        className="inline-flex min-h-12 items-center text-primary hover:underline"
      >
        {t("admin.person.back")}
      </Link>
    </p>
  );
  if (!person) {
    return (
      <>
        {back}
        <PageTitle title={t("admin.people.title")} />
        <Empty>{t("admin.person.notFound")}</Empty>
      </>
    );
  }
  const [doneCode, doneCount] = (done ?? "").split(".");
  const doneText =
    doneCode === "sessions_ended"
      ? t("admin.person.done.sessions", { count: Number(doneCount ?? 0) })
      : doneCode === "suspended"
        ? t("admin.person.done.suspended")
        : doneCode === "restored"
          ? t("admin.person.done.restored")
          : null;
  const own = person.id === me.userId;
  const actable = person.status === "ACTIVE" || person.status === "LOCKED";
  const reasonLabel = t("admin.person.reason");
  const reasonHint = t("admin.person.reasonHint");
  return (
    <>
      {back}
      <PageTitle
        title={person.displayName ?? t("admin.people.unnamed")}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <Badge status={person.status} />
            {person.isStaff && <span>{t("admin.people.staff")}</span>}
          </span>
        }
      />
      {doneText && (
        <p role="status" className="mb-6 max-w-xl rounded-lg bg-success-subtle p-4 bv-type-body">
          {doneText}
        </p>
      )}
      <dl className="mb-8 grid max-w-2xl gap-x-6 gap-y-2 bv-type-body sm:grid-cols-[auto_1fr]">
        <dt className="text-fg-muted">{t("admin.people.col.phone")}</dt>
        <dd>{person.phone ?? "—"}</dd>
        <dt className="text-fg-muted">{t("admin.people.col.email")}</dt>
        <dd>{person.email ?? "—"}</dd>
        <dt className="text-fg-muted">{t("admin.person.country")}</dt>
        <dd>{person.countryCode ?? "—"}</dd>
        <dt className="text-fg-muted">{t("admin.person.joined")}</dt>
        <dd>
          <Stamp value={person.createdAt} language={language} />
        </dd>
        <dt className="text-fg-muted">{t("admin.people.col.lastSignIn")}</dt>
        <dd>
          <Stamp value={person.lastLoginAt} language={language} />
        </dd>
        {person.phoneChangedAt && (
          <>
            <dt className="text-fg-muted">{t("admin.person.phoneChanged")}</dt>
            <dd>
              <Stamp value={person.phoneChangedAt} language={language} />
            </dd>
          </>
        )}
        <dt className="text-fg-muted">{t("admin.people.col.sessions")}</dt>
        <dd>{person.activeSessions}</dd>
        <dt className="text-fg-muted">{t("admin.person.businesses")}</dt>
        <dd>
          {person.organizations.length === 0 ? (
            "—"
          ) : (
            <ul className="flex flex-col">
              {person.organizations.map((o) => (
                <li key={o.orgId}>
                  <Link
                    href={adminPath(`/organizations/${o.orgId}`)}
                    className="inline-flex min-h-12 items-center text-primary hover:underline"
                  >
                    {o.displayName}
                  </Link>
                  {o.isOwner && (
                    <span className="ms-2 bv-type-caption text-fg-muted">
                      {t("admin.person.owner")}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </dd>
      </dl>

      <section aria-labelledby="actions" className="mb-10 flex max-w-2xl flex-col gap-3">
        <h2 id="actions" className="bv-type-title2">
          {t("admin.person.actions")}
        </h2>
        {person.isStaff || own ? (
          <p className="bv-type-caption text-fg-muted">
            {own ? t("admin.person.own") : t("admin.person.staffAccount")}
          </p>
        ) : !canAct ? (
          <p className="bv-type-caption text-fg-muted">
            {t("admin.person.noActRole", { permission: MANAGE })}
          </p>
        ) : !stepUp ? (
          <ConfirmPanel what="" text={confirmText(t, t("admin.person.stepUpWhat"))} />
        ) : (
          <div className="flex flex-wrap gap-3">
            {(actable || person.status === "SUSPENDED") && (
              <ActionDialog
                trigger={t("admin.person.endSessions")}
                title={t("admin.person.endSessionsTitle")}
                description={t("admin.person.endSessionsBody")}
                submitLabel={t("admin.person.endSessionsSubmit")}
                cancelLabel={t("admin.cancel")}
                action={endSessions.bind(null, userId)}
              >
                <ReasonField label={reasonLabel} hint={reasonHint} />
              </ActionDialog>
            )}
            {actable && (
              <ActionDialog
                trigger={t("admin.person.suspend")}
                title={t("admin.person.suspendTitle")}
                description={t("admin.person.suspendBody")}
                submitLabel={t("admin.person.suspendSubmit")}
                cancelLabel={t("admin.cancel")}
                tone="danger"
                action={suspend.bind(null, userId)}
              >
                <ReasonField label={reasonLabel} hint={reasonHint} />
              </ActionDialog>
            )}
            {person.status === "SUSPENDED" && (
              <ActionDialog
                trigger={t("admin.person.restore")}
                title={t("admin.person.restoreTitle")}
                description={t("admin.person.restoreBody")}
                submitLabel={t("admin.person.restoreSubmit")}
                cancelLabel={t("admin.cancel")}
                action={restore.bind(null, userId)}
              >
                <ReasonField label={reasonLabel} hint={reasonHint} />
              </ActionDialog>
            )}
            {!actable && person.status !== "SUSPENDED" && (
              <p className="bv-type-caption text-fg-muted">{t("admin.person.noActions")}</p>
            )}
          </div>
        )}
      </section>

      <section aria-labelledby="trail" className="max-w-3xl">
        <h2 id="trail" className="bv-type-title2 mb-3">
          {t("admin.person.trail")}
        </h2>
        {!audit ? (
          <p className="bv-type-caption text-fg-muted">
            {t("admin.person.trailNoAccess", { permission: AUDIT })}
          </p>
        ) : !audit.data ? (
          <p role="alert" className="bv-type-label text-danger">
            {t("admin.person.trailFailed")}
          </p>
        ) : audit.data.items.length === 0 ? (
          <Empty>{t("admin.person.trailEmpty")}</Empty>
        ) : (
          <ul className="divide-y divide-border border-y border-border bv-type-body">
            {audit.data.items.map((a) => (
              <li key={a.id} className="flex flex-col gap-1 py-3">
                <p className="font-semibold">
                  {AUDIT_ACTIONS[a.action] ? t(AUDIT_ACTIONS[a.action]!) : a.action}
                </p>
                <p className="text-fg-muted">
                  <Stamp value={a.occurredAt} language={language} />
                </p>
                {a.reason && <p>{a.reason}</p>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
