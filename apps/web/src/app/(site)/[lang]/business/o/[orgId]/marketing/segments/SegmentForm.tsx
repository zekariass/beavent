"use client";

import { useEffect, useState, useTransition, type ReactNode } from "react";
import type { Language } from "@beavent/i18n";
import { defaultDisplayPreferences, formatDualDate } from "@beavent/calendar";
import { calendarLanguage, MARKETING_CHANNELS } from "@beavent/venue";
import {
  buttonClass,
  Field,
  FormMessage,
  inputClass,
  secondaryButtonClass,
} from "@/components/business/ui";
import { translator } from "@/lib/i18n";
import {
  deleteSegment,
  previewSegment,
  saveSegment,
  type SegmentPreview,
  type SegmentRules,
  type SegmentState,
} from "./actions";
import { draftOf, rulesOf, SEGMENT_LANGUAGES, type Draft } from "./rules";

export interface Tag {
  id: string;
  name: string;
}

/**
 * A segment: its name and the rules a client must all meet (every field left empty is a rule not used), with the
 * count of who it selects beside it. The API counts a saved segment, so the count is of the saved rules and the page
 * says when the fields have changed since.
 */
export function SegmentForm({
  language,
  orgId,
  segmentId,
  name,
  rules,
  lastCount,
  tags,
  currency,
  timeZone,
}: {
  language: Language;
  orgId: string;
  segmentId: string | null;
  name: string;
  rules: SegmentRules;
  lastCount?: number;
  tags: Tag[];
  currency: string;
  timeZone: string;
}) {
  const t = translator(language);
  const [saved, setSaved] = useState(() => draftOf(name, rules, currency, timeZone));
  const [draft, setDraft] = useState<Draft>(saved);
  const [message, setMessage] = useState<SegmentState>({});
  const [version, setVersion] = useState(0);
  const [saving, startSave] = useTransition();
  const [removing, startRemove] = useTransition();
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));
  const toggle = (key: "tagsIn" | "tagsNotIn" | "languages" | "agreedChannels", value: string) =>
    setDraft((d) => ({
      ...d,
      [key]: d[key].includes(value) ? d[key].filter((v) => v !== value) : [...d[key], value],
    }));

  const submit = () => {
    const body = rulesOf(draft, currency, timeZone);
    if (!draft.name.trim()) return setMessage({ error: t("portal.marketing.segments.needName") });
    if (!body) return setMessage({ error: t("portal.marketing.segments.badNumber") });
    if (Object.keys(body).length === 0)
      return setMessage({ error: t("portal.marketing.segments.needRule") });
    setMessage({});
    startSave(async () => {
      const result = await saveSegment(language, orgId, segmentId, draft.name, body);
      setMessage(result);
      if (!result.error) {
        setSaved(draft);
        setVersion((v) => v + 1);
      }
    });
  };

  const number = (key: keyof Draft & string, label: string, max: number, hint?: string) => (
    <Field label={label} hint={hint}>
      <input
        type="number"
        inputMode="numeric"
        min={0}
        max={max}
        value={draft[key as "visitsAtLeast"]}
        onChange={(e) => set(key as "visitsAtLeast", e.target.value)}
        className={`${inputClass} max-w-48`}
      />
    </Field>
  );

  const checks = (
    key: "languages" | "agreedChannels",
    options: readonly (readonly [string, string])[],
  ) => (
    <div className="flex flex-wrap gap-x-6 gap-y-1">
      {options.map(([value, label]) => (
        <label key={value} className="bv-type-body flex min-h-12 items-center gap-2">
          <input
            type="checkbox"
            checked={draft[key].includes(value)}
            onChange={() => toggle(key, value)}
            className="size-5 accent-primary"
          />
          {label}
        </label>
      ))}
    </div>
  );

  const tagChecks = (key: "tagsIn" | "tagsNotIn", legend: string) => (
    <fieldset className="flex flex-col gap-1">
      <legend className="bv-type-label">{legend}</legend>
      {tags.length === 0 ? (
        <p className="bv-type-caption text-fg-muted">{t("portal.marketing.segments.noTags")}</p>
      ) : (
        <div className="flex flex-wrap gap-x-6 gap-y-1">
          {tags.map((tag) => (
            <label key={tag.id} className="bv-type-body flex min-h-12 items-center gap-2">
              <input
                type="checkbox"
                checked={draft[key].includes(tag.id)}
                onChange={() => toggle(key, tag.id)}
                className="size-5 accent-primary"
              />
              {tag.name}
            </label>
          ))}
        </div>
      )}
    </fieldset>
  );

  const group = (title: string, children: ReactNode) => (
    <fieldset className="flex flex-col gap-4 border-t border-border pt-5">
      <legend className="bv-type-title2 pe-3">{title}</legend>
      {children}
    </fieldset>
  );

  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,40rem)_minmax(0,1fr)]">
      <form
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Field label={t("portal.marketing.name")}>
          <input
            required
            maxLength={80}
            value={draft.name}
            onChange={(e) => set("name", e.target.value)}
            className={inputClass}
          />
        </Field>
        <p className="bv-type-caption max-w-prose text-fg-muted">
          {t("portal.marketing.segments.rulesHint")}
        </p>

        {group(
          t("portal.marketing.segments.group.visits"),
          <>
            {number(
              "lastVisitOlderThanDays",
              t("portal.marketing.segments.rule.lastVisitOlderThanDays"),
              3650,
              t("portal.marketing.segments.rule.lastVisitOlderThanDays.hint"),
            )}
            {number(
              "lastVisitWithinDays",
              t("portal.marketing.segments.rule.lastVisitWithinDays"),
              3650,
            )}
            {number("visitsAtLeast", t("portal.marketing.segments.rule.visitsAtLeast"), 100000)}
            {number(
              "visitsAtMost",
              t("portal.marketing.segments.rule.visitsAtMost"),
              100000,
              t("portal.marketing.segments.rule.visitsAtMost.hint"),
            )}
            <Field label={t("portal.marketing.segments.rule.upcoming")}>
              <select
                value={draft.upcoming}
                onChange={(e) => set("upcoming", e.target.value as Draft["upcoming"])}
                className={`${inputClass} max-w-72`}
              >
                <option value="">{t("portal.marketing.segments.rule.upcoming.any")}</option>
                <option value="yes">{t("portal.marketing.segments.rule.upcoming.yes")}</option>
                <option value="no">{t("portal.marketing.segments.rule.upcoming.no")}</option>
              </select>
            </Field>
          </>,
        )}

        {group(
          t("portal.marketing.segments.group.spend"),
          <Field
            label={t("portal.marketing.segments.rule.spend", { currency })}
            hint={t("portal.marketing.segments.rule.spend.hint")}
          >
            <input
              inputMode="decimal"
              value={draft.spend}
              onChange={(e) => set("spend", e.target.value)}
              className={`${inputClass} max-w-48`}
            />
          </Field>,
        )}

        {group(
          t("portal.marketing.segments.group.tags"),
          <>
            {tagChecks("tagsIn", t("portal.marketing.segments.rule.tagsIn"))}
            {tagChecks("tagsNotIn", t("portal.marketing.segments.rule.tagsNotIn"))}
          </>,
        )}

        {group(
          t("portal.marketing.segments.group.record"),
          <>
            <Field label={t("portal.marketing.segments.rule.createdAfter")}>
              <input
                type="date"
                value={draft.createdAfter}
                onChange={(e) => set("createdAfter", e.target.value)}
                className={`${inputClass} max-w-48`}
              />
            </Field>
            <Field label={t("portal.marketing.segments.rule.createdBefore")}>
              <input
                type="date"
                value={draft.createdBefore}
                onChange={(e) => set("createdBefore", e.target.value)}
                className={`${inputClass} max-w-48`}
              />
            </Field>
            <fieldset className="flex flex-col gap-1">
              <legend className="bv-type-label">
                {t("portal.marketing.segments.rule.languages")}
              </legend>
              {checks("languages", SEGMENT_LANGUAGES)}
            </fieldset>
          </>,
        )}

        {group(
          t("portal.marketing.segments.group.agreement"),
          <fieldset className="flex flex-col gap-1">
            <legend className="bv-type-label">
              {t("portal.marketing.segments.rule.agreedChannels")}
            </legend>
            {checks(
              "agreedChannels",
              MARKETING_CHANNELS.map((c) => [
                c,
                t(`portal.marketing.channel.${c}` as "portal.marketing.channel.SMS"),
              ]),
            )}
            <p className="bv-type-caption max-w-prose text-fg-muted">
              {t("portal.marketing.segments.rule.agreedChannels.hint")}
            </p>
          </fieldset>,
        )}

        <FormMessage error={message.error} done={message.done} />
        <div className="flex flex-wrap gap-3">
          <button disabled={saving || removing} className={buttonClass}>
            {t("portal.marketing.segments.save")}
          </button>
          {segmentId ? (
            <button
              type="button"
              disabled={saving || removing}
              className={secondaryButtonClass}
              onClick={() =>
                startRemove(async () => {
                  const result = await deleteSegment(language, orgId, segmentId);
                  if (result?.error) setMessage(result);
                })
              }
            >
              {t("portal.marketing.segments.delete")}
            </button>
          ) : null}
        </div>
      </form>

      <aside className="flex flex-col gap-3 lg:sticky lg:top-6 lg:self-start lg:border-s lg:border-border lg:ps-8">
        <h2 className="bv-type-title2">{t("portal.marketing.segments.preview")}</h2>
        {segmentId ? (
          <PreviewPanel
            language={language}
            orgId={orgId}
            segmentId={segmentId}
            version={version}
            dirty={dirty}
            timeZone={timeZone}
            lastCount={lastCount}
          />
        ) : (
          <p className="bv-type-body text-fg-muted">
            {t("portal.marketing.segments.preview.saveFirst")}
          </p>
        )}
      </aside>
    </div>
  );
}

/** Who the saved rules select: how many, who a message on each channel would reach, and a few masked clients. */
function PreviewPanel({
  language,
  orgId,
  segmentId,
  version,
  dirty,
  timeZone,
  lastCount,
}: {
  language: Language;
  orgId: string;
  segmentId: string;
  version: number;
  dirty: boolean;
  timeZone: string;
  lastCount?: number;
}) {
  const t = translator(language);
  // The answer is kept with the request it belongs to; while none has come for the current one, it is loading.
  const [attempt, setAttempt] = useState(0);
  const request = `${segmentId}:${version}:${attempt}`;
  const [answer, setAnswer] = useState<{
    request: string;
    data?: SegmentPreview;
    error?: string;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    previewSegment(language, orgId, segmentId)
      .then((r) => {
        if (!cancelled)
          setAnswer({ request, data: r.preview, error: r.error ?? t("portal.marketing.error") });
      })
      .catch(() => {
        if (!cancelled)
          setAnswer({ request, error: t("portal.marketing.segments.preview.offline") });
      });
    return () => {
      cancelled = true;
    };
    // `t` is built from `language`, which is already listed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language, orgId, segmentId, request]);

  const state:
    | { kind: "loading" }
    | { kind: "error"; text: string }
    | { kind: "ready"; data: SegmentPreview } =
    answer?.request !== request
      ? { kind: "loading" }
      : answer.data
        ? { kind: "ready", data: answer.data }
        : { kind: "error", text: answer.error ?? t("portal.marketing.error") };

  const prefs = defaultDisplayPreferences(calendarLanguage(language), timeZone);
  const channelName = (c: string) =>
    t(`portal.marketing.channel.${c}` as "portal.marketing.channel.SMS");

  return (
    <div className="flex flex-col gap-3" aria-live="polite">
      {dirty ? (
        <p role="status" className="bv-type-label text-fg">
          {t("portal.marketing.segments.preview.dirty")}
        </p>
      ) : null}
      {state.kind === "loading" ? (
        <div role="status" aria-busy="true" className="flex flex-col gap-2">
          <span className="sr-only">{t("portal.marketing.segments.preview.loading")}</span>
          <div className="h-8 w-40 animate-pulse rounded-lg bg-surface" />
          <div className="h-5 w-64 animate-pulse rounded-lg bg-surface" />
          <div className="h-5 w-56 animate-pulse rounded-lg bg-surface" />
          <div className="h-5 w-60 animate-pulse rounded-lg bg-surface" />
          {lastCount !== undefined ? (
            <p className="bv-type-caption text-fg-muted">
              {t("portal.marketing.segments.lastCount", { count: lastCount })}
            </p>
          ) : null}
        </div>
      ) : state.kind === "error" ? (
        <div className="flex flex-col items-start gap-3">
          <p role="alert" className="bv-type-body text-danger">
            {state.text}
          </p>
          <button
            type="button"
            className={secondaryButtonClass}
            onClick={() => setAttempt((n) => n + 1)}
          >
            {t("portal.marketing.segments.preview.retry")}
          </button>
        </div>
      ) : (
        <>
          <p className="bv-type-title2">
            {t("portal.marketing.segments.matching", { count: state.data.matching })}
          </p>
          <p className="bv-type-caption max-w-prose text-fg-muted">
            {t("portal.marketing.segments.matching.hint")}
          </p>
          <ul className="flex flex-col divide-y divide-border border-y border-border">
            {state.data.byChannel.map((r) => (
              <li key={r.channel} className="flex flex-col gap-1 py-2">
                <span className="bv-type-label">
                  {t("portal.marketing.reachOn", {
                    channel: channelName(r.channel),
                    count: r.reachable,
                  })}
                </span>
                {r.suppressed > 0 ? (
                  <span className="bv-type-caption text-fg-muted">
                    {t("portal.marketing.reachStopped", { count: r.suppressed })}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
          <h3 className="bv-type-label">{t("portal.marketing.segments.samples")}</h3>
          {state.data.samples.length === 0 ? (
            <p className="bv-type-body text-fg-muted">
              {t("portal.marketing.segments.samples.none")}
            </p>
          ) : (
            <ul className="flex flex-col divide-y divide-border border-y border-border">
              {state.data.samples.map((s) => (
                <li key={s.customerId} className="flex flex-col gap-1 py-2">
                  <span className="bv-type-body font-semibold">
                    {s.name ?? s.phone ?? s.email ?? "-"}
                  </span>
                  <span className="bv-type-caption break-words text-fg-muted">
                    {[
                      s.name ? s.phone : undefined,
                      s.name || s.phone ? s.email : undefined,
                      t("portal.marketing.segments.visits", { count: s.visits }),
                      s.lastVisitAt
                        ? t("portal.marketing.segments.lastVisit", {
                            date: formatDualDate(s.lastVisitAt, prefs, { year: true }).primary,
                          })
                        : undefined,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
