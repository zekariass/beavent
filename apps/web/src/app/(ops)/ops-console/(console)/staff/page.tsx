import type { MessageKey, Translate } from "@beavent/i18n";
import { ActionDialog, ReasonField } from "@/components/ops/ActionDialog";
import { ConfirmPanel } from "@/components/ops/ConfirmPanel";
import { Stamp } from "@/components/ops/Stamp";
import { Cell, Empty, PageTitle, Table } from "@/components/ops/ui";
import { adminT, confirmText } from "@/lib/ops/language";
import { hasStepUp, staffApi, unwrap } from "@/lib/ops/session";
import { changeStaff, inviteStaff, removeStaff } from "./actions";

const SUPER_ADMIN = "SUPER_ADMIN";

const ROLE_NAMES: Record<string, MessageKey> = {
  SUPER_ADMIN: "admin.staff.role.SUPER_ADMIN",
  OPS_ADMIN: "admin.staff.role.OPS_ADMIN",
  SUPPORT_AGENT: "admin.staff.role.SUPPORT_AGENT",
  FINANCE: "admin.staff.role.FINANCE",
  RISK_ANALYST: "admin.staff.role.RISK_ANALYST",
  MODERATOR: "admin.staff.role.MODERATOR",
  MARKET_MANAGER: "admin.staff.role.MARKET_MANAGER",
  READ_ONLY: "admin.staff.role.READ_ONLY",
};

const roleName = (t: Translate, code: string) => {
  const key = ROLE_NAMES[code];
  return key ? t(key) : code;
};

const field =
  "min-h-12 rounded-lg border border-border-strong bg-surface-raised px-4 py-2 text-base font-normal outline-none focus:border-primary focus:ring-1 focus:ring-primary";

interface Option {
  value: string;
  label: string;
}

/** Role and market pickers, shared by "invite" and "change". */
function RoleFields({
  t,
  roles,
  markets,
  role,
  market,
}: {
  t: Translate;
  roles: Option[];
  markets: Option[];
  role?: string;
  market?: string;
}) {
  return (
    <>
      <label className="bv-type-label flex flex-col gap-2 text-fg">
        {t("admin.staff.role")}
        <select name="role" required defaultValue={role} className={field}>
          {roles.map((r) => (
            <option key={r.value} value={r.value}>
              {r.label}
            </option>
          ))}
        </select>
      </label>
      <label className="bv-type-label flex flex-col gap-2 text-fg">
        {t("admin.staff.market")}
        <select name="market" defaultValue={market ?? ""} className={field}>
          <option value="">{t("admin.staff.allMarkets")}</option>
          {markets.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </select>
        <span className="bv-type-caption font-normal text-fg-muted">
          {t("admin.staff.superAllMarkets")}
        </span>
      </label>
    </>
  );
}

/** Staff and roles (A-22): who holds which staff role in which market; super admins for all markets manage them. */
export default async function StaffPage({ searchParams }: PageProps<"/ops-console/staff">) {
  const { done } = (await searchParams) as { done?: string };
  const { language, t } = await adminT();
  const api = await staffApi();
  const me = unwrap(await api.GET("/v1/admin/me"));
  const superAdmin = me.roles.some((r) => r.roleCode === SUPER_ADMIN && !r.marketCode);
  if (!superAdmin) {
    return (
      <>
        <PageTitle title={t("admin.staff.title")} />
        <Empty>{t("admin.staff.noAccess")}</Empty>
      </>
    );
  }
  const [staff, roleList, marketList, stepUp] = await Promise.all([
    api.GET("/v1/admin/staff"),
    api.GET("/v1/admin/staff-roles"),
    api.GET("/v1/admin/markets"),
    hasStepUp(),
  ]);
  const people = unwrap(staff).items;
  const roles: Option[] = unwrap(roleList).items.map((r) => ({
    value: r.code,
    label: roleName(t, r.code),
  }));
  const marketItems = unwrap(marketList).items;
  const markets: Option[] = marketItems
    .filter((m) => m.status !== "RETIRED")
    .map((m) => ({ value: m.code, label: m.name }));
  const marketName = (code?: string) =>
    code ? (marketItems.find((m) => m.code === code)?.name ?? code) : t("admin.staff.allMarkets");
  const ownSuperGrants =
    people
      .find((p) => p.userId === me.userId)
      ?.roles.filter((r) => r.roleCode === SUPER_ADMIN && !r.marketCode).length ?? 0;

  const [doneCode, doneCount] = (done ?? "").split(".");
  const doneText =
    doneCode === "granted"
      ? t("admin.staff.done.granted")
      : doneCode === "changed"
        ? t("admin.staff.done.changed")
        : doneCode === "removed"
          ? t("admin.staff.done.removed", { count: Number(doneCount ?? 0) })
          : null;
  const reasonLabel = t("admin.person.reason");
  const reasonHint = t("admin.person.reasonHint");
  const rows = people.flatMap((p) => p.roles.map((r) => ({ person: p, grant: r })));

  return (
    <>
      <PageTitle title={t("admin.staff.title")} subtitle={t("admin.staff.subtitle")} />
      {doneText && (
        <p role="status" className="mb-6 max-w-xl rounded-lg bg-success-subtle p-4 bv-type-body">
          {doneText}
        </p>
      )}
      {!stepUp && <ConfirmPanel what="" text={confirmText(t, t("admin.staff.stepUpWhat"))} />}
      {rows.length === 0 ? (
        <Empty>{t("admin.staff.none")}</Empty>
      ) : (
        <Table
          stack
          head={[
            t("admin.staff.col.name"),
            t("admin.staff.col.role"),
            t("admin.staff.col.market"),
            t("admin.staff.col.signIn"),
            t("admin.staff.col.lastActive"),
            t("admin.staff.col.actions"),
          ]}
        >
          {rows.map(({ person, grant }) => {
            const own = person.userId === me.userId;
            const lastSuper = own && grant.roleCode === SUPER_ADMIN && ownSuperGrants <= 1;
            return (
              <tr key={grant.id}>
                <Cell>
                  <span className="font-medium">
                    {person.displayName ?? t("admin.people.unnamed")}
                  </span>
                  {own && (
                    <span className="ms-2 bv-type-caption text-fg-muted">
                      {t("admin.staff.you")}
                    </span>
                  )}
                  <span className="block bv-type-caption text-fg-muted">
                    {person.phone ?? person.email ?? ""}
                  </span>
                </Cell>
                <Cell label={t("admin.staff.col.role")}>
                  <span title={grant.roleCode}>{roleName(t, grant.roleCode)}</span>
                </Cell>
                <Cell label={t("admin.staff.col.market")}>{marketName(grant.marketCode)}</Cell>
                <Cell label={t("admin.staff.col.signIn")}>
                  {person.signInWith.length === 0
                    ? t("admin.staff.signIn.none")
                    : person.signInWith
                        .map((c) =>
                          t(
                            c === "EMAIL" ? "admin.staff.signIn.EMAIL" : "admin.staff.signIn.PHONE",
                          ),
                        )
                        .join(", ")}
                </Cell>
                <Cell label={t("admin.staff.col.lastActive")}>
                  <Stamp value={person.lastActiveAt} language={language} />
                </Cell>
                <Cell>
                  {lastSuper ? (
                    <span className="bv-type-caption font-normal text-fg-muted">
                      {t("admin.staff.lastSuper")}
                    </span>
                  ) : stepUp ? (
                    <div className="flex flex-wrap gap-2">
                      <ActionDialog
                        trigger={t("admin.staff.change")}
                        title={t("admin.staff.changeTitle")}
                        description={t("admin.staff.changeBody")}
                        submitLabel={t("admin.staff.changeSubmit")}
                        cancelLabel={t("admin.cancel")}
                        action={changeStaff.bind(null, grant.id)}
                      >
                        <RoleFields
                          t={t}
                          roles={roles}
                          markets={markets}
                          role={grant.roleCode}
                          market={grant.marketCode}
                        />
                        <ReasonField label={reasonLabel} hint={reasonHint} />
                      </ActionDialog>
                      <ActionDialog
                        trigger={t("admin.staff.remove")}
                        title={t("admin.staff.removeTitle")}
                        description={t("admin.staff.removeBody")}
                        submitLabel={t("admin.staff.removeSubmit")}
                        cancelLabel={t("admin.cancel")}
                        tone="danger"
                        action={removeStaff.bind(null, grant.id)}
                      >
                        <ReasonField label={reasonLabel} hint={reasonHint} />
                      </ActionDialog>
                    </div>
                  ) : null}
                </Cell>
              </tr>
            );
          })}
        </Table>
      )}
      {stepUp && (
        <div className="mt-6">
          <ActionDialog
            trigger={t("admin.staff.invite")}
            title={t("admin.staff.inviteTitle")}
            description={t("admin.staff.inviteBody")}
            submitLabel={t("admin.staff.inviteSubmit")}
            cancelLabel={t("admin.cancel")}
            triggerTone="primary"
            action={inviteStaff}
          >
            <label className="bv-type-label flex flex-col gap-2 text-fg">
              {t("admin.staff.contact")}
              <input name="contact" required autoComplete="off" maxLength={254} className={field} />
              <span className="bv-type-caption font-normal text-fg-muted">
                {t("admin.staff.contactHint")}
              </span>
            </label>
            <RoleFields t={t} roles={roles} markets={markets} role="SUPPORT_AGENT" />
            <ReasonField label={reasonLabel} hint={reasonHint} />
          </ActionDialog>
        </div>
      )}
    </>
  );
}
