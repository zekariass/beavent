import Link from "next/link";
import type { ReactNode } from "react";
import { defaultDisplayPreferences, formatDualDate } from "@beavent/calendar";
import { localized } from "@beavent/i18n";
import {
  Notice,
  PageHeader,
  Section,
  StatusLabel,
  listClass,
  rowLinkClass,
  tableHeadClass,
  tableWrapClass,
} from "@/components/business/ui";
import {
  roleHint,
  roleName,
  type LocationChoice,
  type PermissionChoice,
  type RoleChoice,
} from "@/lib/business/access";
import { routeLanguage, translator } from "@/lib/i18n";
import { portalApi, unwrap } from "@/lib/business/session";
import { AddStaffForm } from "./AddStaffForm";
import {
  DeleteRoleDialog,
  InvitationActions,
  InviteDialog,
  MemberDialog,
  RoleDialog,
} from "./TeamDialogs";

/** Team and roles (W-BC-25): who works here and what they can do, invitations, roles, and who takes bookings. */
export default async function TeamPage({ params }: PageProps<"/[lang]/business/o/[orgId]/team">) {
  const { lang, orgId } = await params;
  const language = routeLanguage(lang);
  const t = translator(language);
  const api = await portalApi(language);
  const [org, membersResult, invitationsResult, rolesResult, permissionsResult, locations] =
    await Promise.all([
      api.GET("/v1/orgs/{orgId}", { params: { path: { orgId } } }).then(unwrap),
      api.GET("/v1/orgs/{orgId}/members", { params: { path: { orgId }, query: { limit: 100 } } }),
      api.GET("/v1/orgs/{orgId}/invitations", { params: { path: { orgId } } }),
      api.GET("/v1/orgs/{orgId}/roles", { params: { path: { orgId } } }),
      api.GET("/v1/ref/permissions"),
      api
        .GET("/v1/orgs/{orgId}/locations", { params: { path: { orgId }, query: { limit: 100 } } })
        .then(unwrap),
    ]);
  const caps = new Set<string>(org.capabilities);
  const bookable = caps.size === 0 || caps.has("APPOINTMENTS") || caps.has("CLASSES");
  const header = (action?: ReactNode) => (
    <PageHeader
      title={t("portal.team.title")}
      subtitle={t("access.team.subtitle")}
      action={action}
    />
  );

  // Seeing the team needs the right to manage it: without it, say so instead of an error page.
  if (membersResult.response.status === 403 || rolesResult.response.status === 403) {
    return (
      <>
        {header()}
        <Notice>{t("access.noAccess")}</Notice>
      </>
    );
  }
  const members = unwrap(membersResult).items.filter((m) => m.status !== "REMOVED");
  const invitations = (invitationsResult.data?.items ?? []).filter(
    (i) => i.status === "PENDING" || i.status === "EXPIRED",
  );
  const roles: RoleChoice[] = unwrap(rolesResult).items.map((r) => ({
    id: r.id,
    code: r.code,
    name: r.name,
    description: r.description ?? "",
    isSystem: r.isSystem,
    permissions: r.permissions,
  }));
  const permissions: PermissionChoice[] = (permissionsResult.data?.items ?? [])
    .filter((p) => !p.code.startsWith("admin."))
    .map((p) => ({
      code: p.code,
      module: p.module,
      description: p.description,
      sensitive: p.isSensitive,
    }));
  const places: LocationChoice[] = locations.items.map((l) => ({ id: l.id, label: l.name }));
  const placeNames = new Map(places.map((p) => [p.id, p.label]));
  const roleById = new Map(roles.map((r) => [r.id, r]));
  const prefs = defaultDisplayPreferences(language);
  const worksAt = (all: boolean, ids: readonly string[]) =>
    all || ids.length === 0 || places.length < 2
      ? t("access.allLocations")
      : ids
          .map((id) => placeNames.get(id) ?? "")
          .filter(Boolean)
          .join(", ");
  const nameOf = (id: string) => {
    const role = roleById.get(id);
    return role ? roleName(t, role) : "";
  };

  const staff = bookable
    ? unwrap(await api.GET("/v1/orgs/{orgId}/staff", { params: { path: { orgId } } }))
    : null;
  const services = bookable
    ? unwrap(
        await api.GET("/v1/orgs/{orgId}/services", {
          params: { path: { orgId }, query: { limit: 100 } },
        }),
      )
    : null;

  const cell = "px-4 py-3 align-top max-md:block max-md:px-4 max-md:py-0.5";
  return (
    <>
      {header(<InviteDialog language={language} orgId={orgId} roles={roles} locations={places} />)}

      <div className={tableWrapClass}>
        <table className="w-full text-start">
          <thead className={`${tableHeadClass} max-md:sr-only`}>
            <tr>
              {(
                [
                  "access.col.name",
                  "access.col.role",
                  "access.col.works",
                  "access.col.signIn",
                ] as const
              ).map((key) => (
                <th key={key} className="px-4 py-3 text-start font-normal">
                  {t(key)}
                </th>
              ))}
              <th className="px-4 py-3">
                <span className="sr-only">{t("access.member.change")}</span>
              </th>
            </tr>
          </thead>
          <tbody className="bv-type-body divide-y divide-border">
            {members.map((m) => (
              <tr key={m.id} className="max-md:block max-md:py-3">
                <td className={`${cell} font-semibold`}>{m.displayName}</td>
                <td className={`${cell} text-fg-muted`}>
                  {m.isOwner ? t("access.owner") : nameOf(m.roleId)}
                </td>
                <td className={`${cell} text-fg-muted`}>
                  {worksAt(m.allLocations, m.locationIds)}
                </td>
                <td className={cell}>
                  <StatusLabel tone={m.status === "ACTIVE" ? "success" : "warning"}>
                    {m.status === "ACTIVE"
                      ? t("access.status.active")
                      : t("access.status.suspended")}
                  </StatusLabel>
                </td>
                <td className={`${cell} text-end max-md:text-start`}>
                  <MemberDialog
                    language={language}
                    orgId={orgId}
                    member={{
                      id: m.id,
                      name: m.displayName,
                      roleId: m.roleId,
                      status: m.status,
                      isOwner: m.isOwner,
                      locationIds: m.allLocations ? [] : m.locationIds,
                    }}
                    roles={roles}
                    locations={places}
                  />
                </td>
              </tr>
            ))}
            {invitations.map((i) => {
              const expired = i.status === "EXPIRED";
              return (
                <tr key={i.id} className="max-md:block max-md:py-3">
                  <td className={`${cell} font-semibold`}>{i.phone ?? i.email}</td>
                  <td className={`${cell} text-fg-muted`}>{nameOf(i.roleId)}</td>
                  <td className={`${cell} text-fg-muted`}>{worksAt(false, i.locationIds ?? [])}</td>
                  <td className={cell}>
                    <div className="flex flex-col gap-1">
                      <StatusLabel tone={expired ? "danger" : "info"}>
                        {expired ? t("access.status.expired") : t("access.status.invited")}
                      </StatusLabel>
                      {expired ? null : (
                        <span className="bv-type-caption text-fg-muted">
                          {t("access.status.until", {
                            date: formatDualDate(i.expiresAt, prefs).primary,
                          })}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className={`${cell} text-end max-md:text-start`}>
                    <InvitationActions
                      language={language}
                      orgId={orgId}
                      invitation={{
                        id: i.id,
                        phone: i.phone,
                        email: i.email,
                        roleId: i.roleId,
                        locationIds: i.locationIds,
                      }}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {members.length + invitations.length <= 1 ? (
        <p className="bv-type-body text-fg-muted">{t("access.nobody")}</p>
      ) : null}

      <Section title={t("access.roles.title")}>
        <p className="bv-type-body -mt-1 text-fg-muted">{t("access.roles.subtitle")}</p>
        <ul className={listClass}>
          {roles.map((r) => (
            <li
              key={r.id}
              className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3"
            >
              <div className="flex min-w-0 flex-1 basis-64 flex-col">
                <span className="bv-type-body font-semibold">{roleName(t, r)}</span>
                <span className="bv-type-caption text-fg-muted">
                  {roleHint(t, r) || t("access.roles.count", { count: r.permissions.length })}
                </span>
              </div>
              {r.isSystem ? (
                <span className="bv-type-caption text-fg-muted">{t("access.roles.builtIn")}</span>
              ) : (
                <div className="flex items-center gap-4">
                  <RoleDialog
                    language={language}
                    orgId={orgId}
                    role={r}
                    roles={roles}
                    permissions={permissions}
                  />
                  <DeleteRoleDialog language={language} orgId={orgId} role={r} />
                </div>
              )}
            </li>
          ))}
        </ul>
        <div>
          <RoleDialog language={language} orgId={orgId} roles={roles} permissions={permissions} />
        </div>
      </Section>

      {staff && services ? (
        <Section title={t("access.bookable.title")}>
          <p className="bv-type-body -mt-1 text-fg-muted">{t("access.bookable.hint")}</p>
          {staff.items.length === 0 ? (
            <p className="text-fg-muted">{t("portal.team.empty")}</p>
          ) : (
            <ul className={listClass}>
              {staff.items.map((s) => (
                <li key={s.id}>
                  <Link
                    href={`/${language}/business/o/${orgId}/team/${s.id}`}
                    className={rowLinkClass}
                  >
                    <span>{s.displayName}</span>
                    <span className="bv-type-caption text-fg-muted">{s.jobTitle ?? ""}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <AddStaffForm
            language={language}
            orgId={orgId}
            locations={places}
            services={services.items.map((s) => ({
              id: s.id,
              label: localized(s.name, language),
            }))}
            labels={{
              add: t("portal.team.add"),
              name: t("portal.team.name"),
              jobTitle: t("portal.team.jobTitle"),
              locations: t("portal.service.locations"),
              services: t("portal.team.services"),
            }}
          />
        </Section>
      ) : null}
    </>
  );
}
