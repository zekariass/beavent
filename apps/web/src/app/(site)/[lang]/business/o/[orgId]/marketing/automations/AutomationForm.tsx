"use client";

import { useActionState, useState } from "react";
import type { Language } from "@beavent/i18n";
import { MARKETING_CHANNELS, MAX_PUSH_TEXT, type Automation } from "@beavent/venue";
import {
  chipClass,
  Field,
  FormMessage,
  inputClass,
  switchClass,
  secondaryButtonLargeClass,
} from "@/components/business/ui";
import { translator } from "@/lib/i18n";
import type { SegmentChoice } from "../CampaignForm";
import { saveAutomation, type AutomationState } from "./actions";

/** One automation: its switch, when it fires, where it goes, and the template as clients will read it. */
export function AutomationForm({
  language,
  orgId,
  automation,
  segments,
}: {
  language: Language;
  orgId: string;
  automation: Automation;
  segments: SegmentChoice[];
}) {
  const t = translator(language);
  const [state, action, pending] = useActionState(
    saveAutomation.bind(null, language, orgId, automation.trigger),
    {} as AutomationState,
  );
  const [channels, setChannels] = useState<string[]>(automation.channels);
  const [en, setEn] = useState(automation.texts.en ?? "");
  const [am, setAm] = useState(automation.texts.am ?? "");
  const hasDays = automation.trigger !== "BIRTHDAY";
  const withSubject = channels.includes("EMAIL") || channels.includes("PUSH");
  const toggle = (channel: string) =>
    setChannels((all) =>
      all.includes(channel) ? all.filter((c) => c !== channel) : [...all, channel],
    );
  const long = (text: string) => channels.includes("PUSH") && [...text].length > MAX_PUSH_TEXT;
  const key = (suffix: string) => `portal.marketing.auto.${automation.trigger}${suffix}` as never;

  return (
    <form action={action} className="flex max-w-2xl flex-col gap-4">
      <label className="flex min-h-14 items-center justify-between gap-4 border-b border-border">
        <span className="bv-type-body">{t("portal.marketing.auto.enabled")}</span>
        <input
          type="checkbox"
          name="enabled"
          defaultChecked={automation.enabled}
          className={switchClass}
        />
      </label>
      {hasDays ? (
        <Field label={t(key(".days"))}>
          <input
            name="days"
            type="number"
            min={1}
            max={730}
            defaultValue={automation.days}
            className={`${inputClass} max-w-40`}
          />
        </Field>
      ) : null}
      <fieldset className="flex flex-col gap-2">
        <legend className="bv-type-label">{t("portal.marketing.channels")}</legend>
        <div className="flex flex-wrap gap-2">
          {MARKETING_CHANNELS.map((channel) => (
            <label key={channel} className={chipClass}>
              <input
                type="checkbox"
                name="channels"
                value={channel}
                checked={channels.includes(channel)}
                onChange={() => toggle(channel)}
                className="sr-only"
              />
              {t(`portal.marketing.channel.${channel}` as "portal.marketing.channel.SMS")}
            </label>
          ))}
        </div>
        <p className="bv-type-caption max-w-prose text-fg-muted">
          {t("portal.marketing.auto.channelsHint")}
        </p>
      </fieldset>
      {segments.length > 0 || automation.segmentId ? (
        <Field label={t("portal.marketing.segment")} hint={t("portal.marketing.segment.autoHint")}>
          <select
            name="segmentId"
            defaultValue={automation.segmentId ?? ""}
            className={`${inputClass} max-w-md`}
          >
            <option value="">{t("portal.marketing.segment.none")}</option>
            {segments.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
      ) : null}
      <Field
        label={t("portal.marketing.textEn")}
        hint={long(en) ? t("portal.marketing.pushLong", { max: MAX_PUSH_TEXT }) : undefined}
      >
        <textarea
          name="textEn"
          rows={3}
          maxLength={480}
          value={en}
          onChange={(e) => setEn(e.target.value)}
          className={inputClass}
        />
      </Field>
      <Field
        label={t("portal.marketing.textAm")}
        hint={long(am) ? t("portal.marketing.pushLong", { max: MAX_PUSH_TEXT }) : undefined}
      >
        <textarea
          name="textAm"
          rows={3}
          maxLength={480}
          lang="am"
          value={am}
          onChange={(e) => setAm(e.target.value)}
          className={inputClass}
        />
      </Field>
      {withSubject ? (
        <>
          <Field label={t("portal.marketing.subjectEn")}>
            <input
              name="subjectEn"
              maxLength={80}
              defaultValue={automation.subjects.en}
              className={inputClass}
            />
          </Field>
          <Field label={t("portal.marketing.subjectAm")}>
            <input
              name="subjectAm"
              lang="am"
              maxLength={80}
              defaultValue={automation.subjects.am}
              className={inputClass}
            />
          </Field>
        </>
      ) : null}
      <p className="bv-type-caption max-w-prose text-fg-muted">
        {automation.customText
          ? t("portal.marketing.auto.custom")
          : t("portal.marketing.auto.platformText")}{" "}
        {t("portal.marketing.textHint", { token: "{name}" })}
      </p>
      <FormMessage error={state.error} done={state.done} />
      <button disabled={pending} className={`self-start ${secondaryButtonLargeClass}`}>
        {t("portal.marketing.auto.save")}
      </button>
    </form>
  );
}
