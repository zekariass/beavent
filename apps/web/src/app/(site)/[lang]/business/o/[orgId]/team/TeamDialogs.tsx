"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import type { Language } from "@beavent/i18n";
import { GuardedDialog } from "@/components/business/GuardedDialog";
import {
  Field,
  FormMessage,
  buttonClass,
  chipClass,
  dangerTextButtonClass,
  inputClass,
  secondaryButtonClass,
  switchClass,
  textButtonClass,
} from "@/components/business/ui";
import {
  roleName,
  wordFor,
  type LocationChoice,
  type PermissionChoice,
  type RoleChoice,
} from "@/lib/business/access";
import { translator } from "@/lib/i18n";
import {
  cancelInvitation,
  changeMember,
  deleteRole,
  inviteMember,
  removeMember,
  resendInvitation,
  saveRole,
  setMemberStatus,
  type InvitationCopy,
} from "./access-actions";

/** Which locations a person works at: none ticked means every location. */
function LocationChips({
  language,
  locations,
  selected,
}: {
  language: Language;
  locations: LocationChoice[];
  selected?: string[];
}) {
  const t = translator(language);
  if (locations.length < 2) return null;
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="bv-type-label mb-2">{t("access.member.locations")}</legend>
      <div className="flex flex-wrap gap-2">
        {locations.map((l) => (
          <label key={l.id} className={chipClass}>
            <input
              type="checkbox"
              name="locationIds"
              value={l.id}
              defaultChecked={selected?.includes(l.id)}
              className="sr-only"
            />
            {l.label}
          </label>
        ))}
      </div>
      <p className="bv-type-caption text-fg-muted">{t("access.member.locationsHint")}</p>
    </fieldset>
  );
}

function RoleSelect({
  language,
  roles,
  defaultValue,
}: {
  language: Language;
  roles: RoleChoice[];
  defaultValue?: string;
}) {
  const t = translator(language);
  return (
    <Field label={t("access.member.role")}>
      <select name="roleId" required defaultValue={defaultValue} className={inputClass}>
        {roles
          .filter((r) => r.code !== "OWNER" || r.id === defaultValue)
          .map((r) => (
            <option key={r.id} value={r.id}>
              {roleName(t, r)}
            </option>
          ))}
      </select>
    </Field>
  );
}

/** "Invite someone": a phone number or an email, a role, and (for a business with several places) where they work. */
export function InviteDialog({
  language,
  orgId,
  roles,
  locations,
}: {
  language: Language;
  orgId: string;
  roles: RoleChoice[];
  locations: LocationChoice[];
}) {
  const t = translator(language);
  return (
    <GuardedDialog
      language={language}
      trigger={t("access.invite")}
      triggerClassName={buttonClass}
      title={t("access.invite.title")}
      description={t("access.invite.body")}
      submitLabel={t("access.invite.send")}
      stepUpWhy={t("access.invite.stepUp")}
      run={inviteMember.bind(null, language, orgId)}
    >
      <Field label={t("access.invite.contact")} hint={t("access.invite.contactHint")}>
        <input
          name="contact"
          required
          autoComplete="off"
          inputMode="email"
          className={inputClass}
        />
      </Field>
      <RoleSelect
        language={language}
        roles={roles}
        defaultValue={roles.find((r) => r.code === "RECEPTIONIST")?.id}
      />
      <LocationChips language={language} locations={locations} />
    </GuardedDialog>
  );
}

export interface MemberCopy {
  id: string;
  name: string;
  roleId: string;
  status: string;
  isOwner: boolean;
  locationIds: string[];
}

/**
 * One member: change the role and where they work, suspend or turn back on their sign-in, or take them off the team.
 * The owner is shown but cannot be changed here.
 */
export function MemberDialog({
  language,
  orgId,
  member,
  roles,
  locations,
}: {
  language: Language;
  orgId: string;
  member: MemberCopy;
  roles: RoleChoice[];
  locations: LocationChoice[];
}) {
  const t = translator(language);
  const [confirming, setConfirming] = useState(false);
  const suspended = member.status === "SUSPENDED";
  const run = async (form: FormData) => {
    const intent = String(form.get("intent") ?? "primary");
    if (intent === "toggle")
      return setMemberStatus(language, orgId, member.id, suspended ? "ACTIVE" : "SUSPENDED", form);
    if (intent === "remove") return removeMember(language, orgId, member.id, form);
    return changeMember(language, orgId, member.id, form);
  };
  return (
    <GuardedDialog
      language={language}
      trigger={t("access.member.change")}
      triggerClassName={textButtonClass}
      title={member.name}
      description={member.isOwner ? t("access.member.ownerNote") : undefined}
      submitLabel={t("access.member.save")}
      stepUpWhy={t("access.member.stepUp")}
      run={run}
    >
      {member.isOwner ? null : (
        <>
          <RoleSelect language={language} roles={roles} defaultValue={member.roleId} />
          <LocationChips language={language} locations={locations} selected={member.locationIds} />
          <div className="flex flex-col gap-3 border-t border-border pt-4">
            <p className="bv-type-body text-fg-muted">
              {suspended ? null : t("access.member.suspendBody", { name: member.name })}
            </p>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
              <button name="intent" value="toggle" className={textButtonClass}>
                {suspended ? t("access.member.reactivate") : t("access.member.suspend")}
              </button>
              {confirming ? null : (
                <button
                  type="button"
                  className={dangerTextButtonClass}
                  onClick={() => setConfirming(true)}
                >
                  {t("access.member.remove")}
                </button>
              )}
            </div>
            {confirming ? (
              <div className="flex flex-col gap-3 rounded-lg bg-danger-subtle p-4">
                <p className="bv-type-body font-semibold">
                  {t("access.member.removeTitle", { name: member.name })}
                </p>
                <p className="bv-type-body">
                  {t("access.member.removeBody", { name: member.name })}
                </p>
                <div className="flex flex-wrap gap-3">
                  <button name="intent" value="remove" className={dangerTextButtonClass}>
                    {t("access.member.remove")}
                  </button>
                  <button
                    type="button"
                    className={textButtonClass}
                    onClick={() => setConfirming(false)}
                  >
                    {t("access.cancel")}
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </>
      )}
    </GuardedDialog>
  );
}

/** A pending invitation: send it again (a new link) or cancel it. */
export function InvitationActions({
  language,
  orgId,
  invitation,
}: {
  language: Language;
  orgId: string;
  invitation: InvitationCopy;
}) {
  const t = translator(language);
  const router = useRouter();
  const [message, setMessage] = useState<{ error?: string; done?: string }>({});
  const [pending, start] = useTransition();
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <button
        type="button"
        disabled={pending}
        className={textButtonClass}
        onClick={() =>
          start(async () => {
            setMessage(await resendInvitation(language, orgId, invitation));
            router.refresh();
          })
        }
      >
        {t("access.invite.resend")}
      </button>
      <GuardedDialog
        language={language}
        trigger={t("access.invite.cancel")}
        triggerClassName={dangerTextButtonClass}
        title={t("access.invite.cancelTitle")}
        description={t("access.invite.cancelBody")}
        submitLabel={t("access.invite.cancel")}
        tone="danger"
        run={async () => cancelInvitation(language, orgId, invitation.id)}
      />
      <FormMessage error={message.error} done={message.done} />
    </div>
  );
}

/** The role editor: a name, what it is for and the things it can do, grouped like the rest of the console. */
export function RoleDialog({
  language,
  orgId,
  role,
  roles,
  permissions,
}: {
  language: Language;
  orgId: string;
  /** The role being changed; none for a new one. */
  role?: RoleChoice;
  /** Every role, to start a new one from. */
  roles: RoleChoice[];
  permissions: PermissionChoice[];
}) {
  const t = translator(language);
  const [selected, setSelected] = useState<Set<string>>(new Set(role?.permissions ?? []));
  const modules = useMemo(() => {
    const byModule = new Map<string, PermissionChoice[]>();
    for (const p of permissions) byModule.set(p.module, [...(byModule.get(p.module) ?? []), p]);
    return [...byModule.entries()];
  }, [permissions]);
  const toggle = (code: string) =>
    setSelected((now) => {
      const next = new Set(now);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });
  return (
    <GuardedDialog
      language={language}
      wide
      trigger={role ? t("access.roles.edit") : t("access.roles.new")}
      triggerClassName={role ? textButtonClass : secondaryButtonClass}
      title={role ? t("access.roles.formEdit", { name: role.name }) : t("access.roles.formNew")}
      submitLabel={role ? t("access.roles.save") : t("access.roles.create")}
      stepUpWhy={t("access.roles.stepUp")}
      run={saveRole.bind(null, language, orgId, role?.id ?? null)}
    >
      <Field label={t("access.roles.name")}>
        <input
          name="name"
          required
          maxLength={80}
          defaultValue={role?.name}
          className={inputClass}
        />
      </Field>
      <Field label={t("access.roles.description")}>
        <input
          name="description"
          maxLength={300}
          defaultValue={role?.description}
          className={inputClass}
        />
      </Field>
      {role ? null : (
        <Field label={t("access.roles.startFrom")}>
          <select
            name="basedOn"
            defaultValue=""
            className={inputClass}
            onChange={(e) =>
              setSelected(new Set(roles.find((r) => r.id === e.target.value)?.permissions ?? []))
            }
          >
            <option value="">{t("access.roles.startNone")}</option>
            {roles.map((r) => (
              <option key={r.id} value={r.id}>
                {roleName(t, r)}
              </option>
            ))}
          </select>
        </Field>
      )}
      <div className="flex flex-col gap-5">
        <p className="bv-type-title2">{t("access.roles.permissions")}</p>
        {modules.map(([module, list]) => (
          <fieldset key={module} className="flex flex-col">
            <legend className="bv-type-label mb-1 text-fg-muted">
              {wordFor(t, `access.module.${module}`, module)}
            </legend>
            <div className="divide-y divide-border border-y border-border">
              {list.map((p) => (
                <label
                  key={p.code}
                  className="flex min-h-12 cursor-pointer items-center justify-between gap-4 py-2"
                >
                  <span className="flex flex-col">
                    <span className="bv-type-body">
                      {wordFor(t, `access.permission.${p.code}`, p.description)}
                    </span>
                    {p.sensitive ? (
                      <span className="bv-type-caption text-fg-muted">
                        {t("access.roles.sensitive")}
                      </span>
                    ) : null}
                  </span>
                  <input
                    type="checkbox"
                    name="permissions"
                    value={p.code}
                    checked={selected.has(p.code)}
                    onChange={() => toggle(p.code)}
                    className={switchClass}
                  />
                </label>
              ))}
            </div>
          </fieldset>
        ))}
      </div>
    </GuardedDialog>
  );
}

export function DeleteRoleDialog({
  language,
  orgId,
  role,
}: {
  language: Language;
  orgId: string;
  role: RoleChoice;
}) {
  const t = translator(language);
  return (
    <GuardedDialog
      language={language}
      trigger={t("access.roles.delete")}
      triggerClassName={dangerTextButtonClass}
      title={t("access.roles.deleteTitle", { name: role.name })}
      description={t("access.roles.deleteBody")}
      submitLabel={t("access.roles.delete")}
      tone="danger"
      run={deleteRole.bind(null, language, orgId, role.id)}
    />
  );
}
