"use client";

import { useActionState, useState, useTransition } from "react";
import { formatStandardTime, zoned } from "@beavent/calendar";
import type { Language } from "@beavent/i18n";
import { GuardedDialog } from "@/components/business/GuardedDialog";
import {
  Field,
  FormMessage,
  StatusLabel,
  buttonClass,
  dangerTextButtonClass,
  inputClass,
  secondaryButtonClass,
  switchClass,
  tableHeadClass,
  tableWrapClass,
  textButtonClass,
  type StatusTone,
} from "@/components/business/ui";
import { translator } from "@/lib/i18n";
import { newPairingCode, registerDevice, revokeDevice, type PairState } from "./actions";

export interface DeviceRow {
  id: string;
  gate: string;
  who: string;
  status: "PENDING" | "PAIRING_EXPIRED" | "ACTIVE" | "EXPIRED" | "REVOKED";
  /** "Now", "4 min ago", a time, or "Not yet", already worded by the page. */
  lastSeen: string;
  /** The one date of the device, when the event has several and this is not the date shown. */
  dateLabel?: string;
}

const tones: Record<DeviceRow["status"], StatusTone> = {
  PENDING: "info",
  PAIRING_EXPIRED: "warning",
  ACTIVE: "success",
  EXPIRED: "warning",
  REVOKED: "neutral",
};

/** `XXXX-XXXX`, whether or not the API already put the hyphen in. */
const spaced = (code: string) =>
  /^[^-]{8}$/.test(code) ? `${code.slice(0, 4)}-${code.slice(4)}` : code;

/**
 * Pairing and the phones of one event (W-BC-26): a card that makes a one-time pairing code (the code is only in the
 * answer that makes it), and the list of phones with their status and the way to unpair them.
 */
export function DoorDevices({
  language,
  orgId,
  eventId,
  occurrenceId,
  dateLabel,
  timezone,
  canManage,
  devices,
}: {
  language: Language;
  orgId: string;
  eventId: string;
  occurrenceId: string | null;
  dateLabel: string | null;
  timezone: string;
  canManage: boolean;
  devices: DeviceRow[];
}) {
  const t = translator(language);
  const [state, action, pending] = useActionState<PairState, FormData>(
    (previous, form) => registerDevice(language, orgId, eventId, occurrenceId, previous, form),
    {},
  );
  const [issued, setIssued] = useState<PairState["code"] | null>(null);
  const [problem, setProblem] = useState<string | undefined>();
  const [again, startAgain] = useTransition();
  // The newest code is the one on show: from the form, or from "new code" on a waiting phone.
  const shown = issued ?? state.code ?? null;
  const [dismissed, setDismissed] = useState<string | null>(null);
  const visible = shown && shown.pairingCode !== dismissed ? shown : null;

  const reissue = (deviceId: string) =>
    startAgain(async () => {
      const next = await newPairingCode(language, orgId, eventId, deviceId);
      setProblem(next.error);
      if (next.code) {
        setIssued(next.code);
        setDismissed(null);
      }
    });

  // Partner tools keep the 24-hour clock (doc 06 §2.1).
  const ends = (iso: string) => ({
    time: ((z) => formatStandardTime(z.hour, z.minute))(zoned(iso, timezone)),
    minutes: Math.max(1, Math.round((new Date(iso).getTime() - Date.now()) / 60000)),
  });

  return (
    <>
      {canManage ? (
        <section className="flex flex-col gap-4 rounded-xl bg-surface-raised p-6 shadow-raised">
          {visible ? (
            <>
              <h2 className="bv-type-title2">
                {t("doorStaff.pair.code")}
                {dateLabel ? ` · ${dateLabel}` : ""}
              </h2>
              <p className="bv-type-caption text-fg-muted">
                {t("doorStaff.pair.codeFor", { gate: visible.gate })}
              </p>
              <p
                className="bv-type-display text-primary tracking-normal"
                // The code is read out loud and typed on another phone: let it be selected whole.
                translate="no"
              >
                {spaced(visible.pairingCode)}
              </p>
              <p className="bv-type-caption text-fg-muted">
                {t("doorStaff.pair.codeBody", {
                  time: ends(visible.expiresAt).time,
                  minutes: ends(visible.expiresAt).minutes,
                })}
              </p>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  disabled={again}
                  onClick={() => reissue(visible.deviceId)}
                  className={secondaryButtonClass}
                >
                  {t("doorStaff.pair.again")}
                </button>
                <button
                  type="button"
                  onClick={() => setDismissed(visible.pairingCode)}
                  className={textButtonClass}
                >
                  {t("doorStaff.pair.done")}
                </button>
              </div>
            </>
          ) : (
            <form action={action} className="flex flex-col gap-4">
              <h2 className="bv-type-title2">
                {dateLabel
                  ? t("doorStaff.pair.title", { date: dateLabel })
                  : t("doorStaff.pair.titleAll")}
              </h2>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={t("doorStaff.pair.gate")} hint={t("doorStaff.pair.gateHint")}>
                  <input name="gateName" required maxLength={40} className={inputClass} />
                </Field>
                <Field label={t("doorStaff.pair.who")} hint={t("doorStaff.pair.whoHint")}>
                  <input name="staffName" maxLength={60} className={inputClass} />
                </Field>
              </div>
              <label className="flex min-h-12 cursor-pointer items-center justify-between gap-4">
                <span className="bv-type-body">{t("doorStaff.pair.offline")}</span>
                <input type="checkbox" name="offline" defaultChecked className={switchClass} />
              </label>
              <FormMessage error={state.error} />
              <button disabled={pending} className={`self-start ${buttonClass}`}>
                {t("doorStaff.pair.make")}
              </button>
            </form>
          )}
          <FormMessage error={problem} />
        </section>
      ) : null}

      <section className="flex flex-col gap-3">
        <h2 className="bv-type-title1">{t("doorStaff.phones.title")}</h2>
        {devices.length === 0 ? (
          <p className="bv-type-body text-fg-muted">{t("doorStaff.phones.empty")}</p>
        ) : (
          <div className={tableWrapClass}>
            <table className="w-full text-start">
              <thead className={`${tableHeadClass} max-md:sr-only`}>
                <tr>
                  {(
                    [
                      "doorStaff.col.gate",
                      "doorStaff.col.who",
                      "doorStaff.col.lastSeen",
                      "doorStaff.col.status",
                    ] as const
                  ).map((key) => (
                    <th key={key} className="px-4 py-3 text-start font-normal">
                      {t(key)}
                    </th>
                  ))}
                  <th className="px-4 py-3">
                    <span className="sr-only">{t("doorStaff.unpair")}</span>
                  </th>
                </tr>
              </thead>
              <tbody className="bv-type-body divide-y divide-border">
                {devices.map((d) => {
                  const cell = "px-4 py-3 align-top max-md:block max-md:px-4 max-md:py-0.5";
                  const waiting = d.status === "PENDING" || d.status === "PAIRING_EXPIRED";
                  return (
                    <tr key={d.id} className="max-md:block max-md:py-3">
                      <td className={`${cell} font-semibold`}>
                        {d.gate}
                        {d.dateLabel ? (
                          <span className="bv-type-caption block font-normal text-fg-muted">
                            {d.dateLabel}
                          </span>
                        ) : null}
                      </td>
                      <td className={`${cell} text-fg-muted`}>{d.who || "—"}</td>
                      <td className={`${cell} text-fg-muted`}>{d.lastSeen}</td>
                      <td className={cell}>
                        <StatusLabel tone={tones[d.status]}>
                          {t(`doorStaff.status.${d.status}`)}
                        </StatusLabel>
                      </td>
                      <td className={`${cell} text-end max-md:text-start`}>
                        {canManage && d.status !== "REVOKED" ? (
                          <span className="inline-flex flex-wrap items-center gap-x-4">
                            {waiting ? (
                              <button
                                type="button"
                                disabled={again}
                                onClick={() => reissue(d.id)}
                                className={textButtonClass}
                              >
                                {t("doorStaff.newCode")}
                              </button>
                            ) : null}
                            <GuardedDialog
                              language={language}
                              trigger={t("doorStaff.unpair")}
                              triggerClassName={dangerTextButtonClass}
                              title={t("doorStaff.unpair.title", { gate: d.gate })}
                              description={t("doorStaff.unpair.body")}
                              submitLabel={t("doorStaff.unpair")}
                              tone="danger"
                              run={revokeDevice.bind(null, language, orgId, eventId, d.id)}
                            >
                              <Field label={t("doorStaff.unpair.reason")}>
                                <input name="reason" maxLength={200} className={inputClass} />
                              </Field>
                            </GuardedDialog>
                          </span>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
