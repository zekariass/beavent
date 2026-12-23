"use client";

import type { Language } from "@beavent/i18n";
import { GuardedDialog } from "@/components/business/GuardedDialog";
import {
  Field,
  chipClass,
  dangerTextButtonClass,
  inputClass,
  tableHeadClass,
  tableWrapClass,
  textButtonClass,
} from "@/components/business/ui";
import { translator } from "@/lib/i18n";
import { assignStaff, unassignStaff } from "./actions";

export interface AssignmentRow {
  id: string;
  name: string;
  role: string;
  /** The date it is for, when it is for one date only. */
  dateLabel?: string;
}

export interface MemberOption {
  id: string;
  name: string;
}

const ASSIGNABLE = ["CHECK_IN", "BOX_OFFICE", "EVENT_MANAGER"] as const;

/** Who works the door of this event (or this date): the list, and adding someone from the team. */
export function DoorStaff({
  language,
  orgId,
  eventId,
  occurrenceId,
  dateLabel,
  canManage,
  assignments,
  members,
}: {
  language: Language;
  orgId: string;
  eventId: string;
  occurrenceId: string | null;
  dateLabel: string | null;
  canManage: boolean;
  assignments: AssignmentRow[];
  members: MemberOption[];
}) {
  const t = translator(language);
  const cell = "px-4 py-3 align-top max-md:block max-md:px-4 max-md:py-0.5";
  return (
    <section className="flex flex-col gap-3">
      <h2 className="bv-type-title1">
        {dateLabel
          ? t("doorStaff.staff.title", { date: dateLabel })
          : t("doorStaff.staff.titleAll")}
      </h2>
      {assignments.length === 0 ? (
        <p className="bv-type-body text-fg-muted">{t("doorStaff.staff.empty")}</p>
      ) : (
        <div className={tableWrapClass}>
          <table className="w-full text-start">
            <thead className={`${tableHeadClass} max-md:sr-only`}>
              <tr>
                <th className="px-4 py-3 text-start font-normal">{t("doorStaff.col.person")}</th>
                <th className="px-4 py-3 text-start font-normal">{t("doorStaff.col.does")}</th>
                <th className="px-4 py-3">
                  <span className="sr-only">{t("doorStaff.staff.remove")}</span>
                </th>
              </tr>
            </thead>
            <tbody className="bv-type-body divide-y divide-border">
              {assignments.map((a) => (
                <tr key={a.id} className="max-md:block max-md:py-3">
                  <td className={`${cell} font-semibold`}>{a.name}</td>
                  <td className={`${cell} text-fg-muted`}>
                    {t(`doorStaff.staff.role.${a.role}` as "doorStaff.staff.role.CHECK_IN")}
                    {a.dateLabel ? ` · ${a.dateLabel}` : ""}
                  </td>
                  <td className={`${cell} text-end max-md:text-start`}>
                    {canManage ? (
                      <GuardedDialog
                        language={language}
                        trigger={t("doorStaff.staff.remove")}
                        triggerClassName={dangerTextButtonClass}
                        title={t("doorStaff.staff.removeTitle", { name: a.name })}
                        description={t("doorStaff.staff.removeBody")}
                        submitLabel={t("doorStaff.staff.remove")}
                        stepUpWhy={t("doorStaff.staff.stepUp")}
                        tone="danger"
                        run={unassignStaff.bind(null, language, orgId, eventId, a.id)}
                      />
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {canManage ? (
        members.length === 0 ? (
          <p className="bv-type-caption text-fg-muted">{t("doorStaff.staff.noMembers")}</p>
        ) : (
          <div>
            <GuardedDialog
              language={language}
              trigger={t("doorStaff.staff.add")}
              triggerClassName={textButtonClass}
              title={t("doorStaff.staff.add")}
              submitLabel={t("doorStaff.staff.save")}
              stepUpWhy={t("doorStaff.staff.stepUp")}
              run={assignStaff.bind(null, language, orgId, eventId)}
            >
              <Field label={t("doorStaff.staff.person")}>
                <select name="memberId" required className={inputClass}>
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t("doorStaff.staff.role")}>
                <select name="role" required defaultValue="CHECK_IN" className={inputClass}>
                  {ASSIGNABLE.map((r) => (
                    <option key={r} value={r}>
                      {t(`doorStaff.staff.role.${r}`)}
                    </option>
                  ))}
                </select>
              </Field>
              {occurrenceId ? (
                <fieldset className="flex flex-col gap-2">
                  <legend className="bv-type-label mb-2">{t("doorStaff.staff.scope")}</legend>
                  <div className="flex flex-wrap gap-2">
                    <label className={chipClass}>
                      <input type="radio" name="occurrenceId" value="" className="sr-only" />
                      {t("doorStaff.staff.wholeEvent")}
                    </label>
                    <label className={chipClass}>
                      <input
                        type="radio"
                        name="occurrenceId"
                        value={occurrenceId}
                        defaultChecked
                        className="sr-only"
                      />
                      {t("doorStaff.staff.thisDate", { date: dateLabel ?? "" })}
                    </label>
                  </div>
                </fieldset>
              ) : null}
            </GuardedDialog>
          </div>
        )
      ) : null}
    </section>
  );
}
