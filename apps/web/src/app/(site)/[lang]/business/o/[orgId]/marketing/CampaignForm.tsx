"use client";

import { useActionState, useEffect, useState } from "react";
import type { Language } from "@beavent/i18n";
import {
  MARKETING_AUDIENCES,
  MARKETING_CHANNELS,
  MAX_PUSH_TEXT,
  smsLength,
  smsSegments,
  type MarketingAudience,
} from "@beavent/venue";
import {
  buttonClass,
  Field,
  FormMessage,
  inputClass,
  secondaryButtonLargeClass,
} from "@/components/business/ui";
import { translator } from "@/lib/i18n";
import { audienceCount, saveCampaign, type MarketingState } from "./actions";

export interface Place {
  id: string;
  name: string;
}

/** A saved segment offered on a campaign or an automation. */
export interface SegmentChoice {
  id: string;
  name: string;
}

/**
 * A campaign draft: who gets it (with how many that is, as the choice is made), where the link opens, and the message
 * in each language with its length in text messages.
 */
export function CampaignForm({
  language,
  orgId,
  campaignId,
  places,
  segments,
  initial,
}: {
  language: Language;
  orgId: string;
  campaignId: string | null;
  places: Place[];
  segments: SegmentChoice[];
  initial?: {
    name: string;
    audience: MarketingAudience;
    days?: number;
    locationId?: string;
    segmentId?: string;
    en: string;
    am: string;
    channels: string[];
    subjectEn: string;
    subjectAm: string;
  };
}) {
  const t = translator(language);
  const [state, action, pending] = useActionState(
    saveCampaign.bind(null, language, orgId, campaignId),
    {} as MarketingState,
  );
  const [audience, setAudience] = useState<MarketingAudience>(initial?.audience ?? "FOLLOWERS");
  const [days, setDays] = useState(initial?.days ? String(initial.days) : "");
  const [en, setEn] = useState(initial?.en ?? "");
  const [am, setAm] = useState(initial?.am ?? "");
  const [channels, setChannels] = useState<string[]>(initial?.channels ?? ["SMS"]);
  const [counts, setCounts] = useState<Record<string, { reachable: number; suppressed: number }>>(
    {},
  );
  const [segmentId, setSegmentId] = useState(initial?.segmentId ?? "");
  const withDays = audience === "PAST_CLIENTS" || audience === "LAPSED_CLIENTS";
  // A segment narrows a clients' audience; the API refuses it with followers.
  const withSegment = audience !== "FOLLOWERS" && segments.length > 0;
  const chosenSegment = withSegment ? segmentId : "";

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      const n = Number(days);
      for (const channel of channels) {
        void audienceCount(
          language,
          orgId,
          audience,
          withDays && Number.isInteger(n) && n > 0 ? n : undefined,
          channel,
          chosenSegment || undefined,
        ).then((c) => {
          if (!cancelled && c) setCounts((all) => ({ ...all, [channel]: c }));
        });
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [language, orgId, audience, days, withDays, channels, chosenSegment]);

  const toggle = (channel: string) =>
    setChannels((all) =>
      all.includes(channel) ? all.filter((c) => c !== channel) : [...all, channel],
    );
  const label = (channel: string) =>
    t(`portal.marketing.channel.${channel}` as "portal.marketing.channel.SMS");
  const withSubject = channels.includes("EMAIL") || channels.includes("PUSH");
  const tooLongForPush = (text: string) =>
    channels.includes("PUSH") && [...text].length > MAX_PUSH_TEXT;

  const counter = (text: string) => {
    if (!text) return "";
    const parts: string[] = [];
    if (channels.includes("SMS"))
      parts.push(t("portal.marketing.chars", { count: smsLength(text), parts: smsSegments(text) }));
    if (tooLongForPush(text)) parts.push(t("portal.marketing.pushLong", { max: MAX_PUSH_TEXT }));
    return parts.join(" · ");
  };

  return (
    <form action={action} className="flex max-w-2xl flex-col gap-5">
      <Field label={t("portal.marketing.name")}>
        <input
          name="name"
          required
          maxLength={80}
          defaultValue={initial?.name}
          className={inputClass}
        />
      </Field>
      <fieldset className="flex flex-col gap-2">
        <legend className="bv-type-label">{t("portal.marketing.channels")}</legend>
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          {MARKETING_CHANNELS.map((channel) => (
            <label key={channel} className="bv-type-body flex min-h-12 items-center gap-2">
              <input
                type="checkbox"
                name="channels"
                value={channel}
                checked={channels.includes(channel)}
                onChange={() => toggle(channel)}
                className="size-5 accent-primary"
              />
              {label(channel)}
            </label>
          ))}
        </div>
        <p className="bv-type-caption max-w-prose text-fg-muted">
          {t("portal.marketing.channelsHint")}
        </p>
      </fieldset>
      <Field label={t("portal.marketing.audience")} hint={t("portal.marketing.audience.hint")}>
        <select
          name="audience"
          value={audience}
          onChange={(e) => setAudience(e.target.value as MarketingAudience)}
          className={inputClass}
        >
          {MARKETING_AUDIENCES.map((a) => (
            <option key={a} value={a}>
              {t(`portal.marketing.audience.${a}`)}
            </option>
          ))}
        </select>
      </Field>
      {withDays ? (
        <Field
          label={t(`portal.marketing.days.${audience}` as "portal.marketing.days.PAST_CLIENTS")}
        >
          <input
            name="days"
            type="number"
            min={1}
            max={1095}
            value={days}
            placeholder={audience === "PAST_CLIENTS" ? "365" : "90"}
            onChange={(e) => setDays(e.target.value)}
            className={inputClass}
          />
        </Field>
      ) : null}
      {withSegment ? (
        <Field label={t("portal.marketing.segment")} hint={t("portal.marketing.segment.hint")}>
          <select
            name="segmentId"
            value={segmentId}
            onChange={(e) => setSegmentId(e.target.value)}
            className={inputClass}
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
      <ul role="status" className="flex flex-col gap-1">
        {channels.map((channel) => {
          const c = counts[channel];
          return c ? (
            <li key={channel} className="bv-type-label text-fg">
              {t("portal.marketing.reachOn", { channel: label(channel), count: c.reachable })}
              {c.suppressed > 0
                ? ` ${t("portal.marketing.reachStopped", { count: c.suppressed })}`
                : ""}
            </li>
          ) : null;
        })}
      </ul>
      <Field label={t("portal.marketing.place")}>
        <select name="locationId" defaultValue={initial?.locationId ?? ""} className={inputClass}>
          <option value="">{t("portal.marketing.placeFirst")}</option>
          {places.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t("portal.marketing.textEn")} hint={counter(en)}>
        <textarea
          name="textEn"
          rows={4}
          maxLength={480}
          value={en}
          onChange={(e) => setEn(e.target.value)}
          className={inputClass}
        />
      </Field>
      <Field label={t("portal.marketing.textAm")} hint={counter(am)}>
        <textarea
          name="textAm"
          rows={4}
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
              defaultValue={initial?.subjectEn}
              className={inputClass}
            />
          </Field>
          <Field label={t("portal.marketing.subjectAm")}>
            <input
              name="subjectAm"
              lang="am"
              maxLength={80}
              defaultValue={initial?.subjectAm}
              className={inputClass}
            />
          </Field>
        </>
      ) : null}
      <p className="bv-type-caption max-w-prose text-fg-muted">
        {t("portal.marketing.textHint", { token: "{name}" })}
      </p>
      <FormMessage error={state.error} />
      <button
        disabled={pending}
        className={`self-start ${campaignId ? secondaryButtonLargeClass : buttonClass}`}
      >
        {t("portal.marketing.save")}
      </button>
    </form>
  );
}
