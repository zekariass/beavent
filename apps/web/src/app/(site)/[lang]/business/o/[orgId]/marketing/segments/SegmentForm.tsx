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
import { DateInput } from "@/components/business/DateTimeInputs";
import { translator } from "@/lib/i18n";
import {
  deleteSegment,
  previewRules,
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
 * count of who it selects beside it. The count follows the fields as they are typed (a short pause after the last
 * change, then `POST .../segments/preview`); nothing is saved by it.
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
  const [draft, setDraft] = useState<Draft>(() => draftOf(name, rules, currency, timeZone));
  const [message, setMessage] = useState<SegmentState>({});
  const [saving, startSave] = useTransition();
  const [removing, startRemove] = useTransition();
  const live = rulesOf(draft, currency, timeZone);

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
      // The segment's kept count (the list shows it) is refreshed by counting the saved rules once.
      if (!result.error && segmentId)
        void previewSegment(language, orgId, segmentId).catch(() => {});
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
              <DateInput
                language={language}
                value={draft.createdAfter}
                onChange={(e) => set("createdAfter", e.target.value)}
                className={`${inputClass} max-w-48`}
              />
            </Field>
            <Field label={t("portal.marketing.segments.rule.createdBefore")}>
              <DateInput
                language={language}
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
        <PreviewPanel
          language={language}
          orgId={orgId}
          rules={live}
          timeZone={timeZone}
          lastCount={segmentId ? lastCount : undefined}
        />
      </aside>
    </div>
  );
}

/** How long the fields stay unchanged before the count is asked for again. */
const PAUSE_MS = 600;

/**
 * Who the rules in the fields select: how many, who a message on each channel would reach, and a few masked clients.
 * `rules` is what the fields say now: `null` when a number is not one, `{}` when no rule is set (nothing to count).
 * The count is asked for after a short pause once the fields stop changing; an older answer stays on screen, marked as
 * updating, until the new one comes, and a failed or offline request says so with Try again.
 */
function PreviewPanel({
  language,
  orgId,
  rules,
  timeZone,
  lastCount,
}: {
  language: Language;
  orgId: string;
  rules: SegmentRules | null;
  timeZone: string;
  lastCount?: number;
}) {
  const t = translator(language);
  const ruleCount = rules ? Object.keys(rules).length : 0;
  const wanted = rules && ruleCount > 0 ? JSON.stringify(rules) : null;
  // What was asked for after the pause, and the answer to it (kept with its request).
  const [asked, setAsked] = useState<string | null>(wanted);
  const [attempt, setAttempt] = useState(0);
  const request = asked === null ? null : `${asked}:${attempt}`;
  const [answer, setAnswer] = useState<{
    request: string;
    data?: SegmentPreview;
    error?: string;
  } | null>(null);
  const [lastData, setLastData] = useState<SegmentPreview | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setAsked(wanted), wanted === null ? 0 : PAUSE_MS);
    return () => clearTimeout(timer);
  }, [wanted]);

  useEffect(() => {
    if (asked === null || request === null) return;
    let cancelled = false;
    previewRules(language, orgId, JSON.parse(asked) as SegmentRules)
      .then((r) => {
        if (cancelled) return;
        setAnswer({ request, data: r.preview, error: r.error ?? t("portal.marketing.error") });
        if (r.preview) setLastData(r.preview);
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
  }, [language, orgId, request]);

  // Fields that cannot be counted say why; otherwise the answer to the current request, or the last one while updating.
  const current = wanted !== null && asked === wanted && answer?.request === request;
  const state:
    | { kind: "empty"; text: string }
    | { kind: "loading" }
    | { kind: "error"; text: string }
    | { kind: "ready"; data: SegmentPreview; updating: boolean } =
    rules === null
      ? { kind: "empty", text: t("portal.marketing.segments.preview.badNumber") }
      : wanted === null
        ? { kind: "empty", text: t("portal.marketing.segments.preview.needRule") }
        : current && answer?.data
          ? { kind: "ready", data: answer.data, updating: false }
          : current
            ? { kind: "error", text: answer?.error ?? t("portal.marketing.error") }
            : lastData
              ? { kind: "ready", data: lastData, updating: true }
              : { kind: "loading" };

  const prefs = defaultDisplayPreferences(calendarLanguage(language), timeZone);
  const channelName = (c: string) =>
    t(`portal.marketing.channel.${c}` as "portal.marketing.channel.SMS");

  return (
    <div className="flex flex-col gap-3" aria-live="polite">
      <p className="bv-type-caption max-w-prose text-fg-muted">
        {t("portal.marketing.segments.preview.live")}
      </p>
      {state.kind === "empty" ? (
        <p className="bv-type-body text-fg-muted">{state.text}</p>
      ) : state.kind === "loading" ? (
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
        <div
          className={`flex flex-col gap-3 ${state.updating ? "opacity-60" : ""}`}
          aria-busy={state.updating}
        >
          {state.updating ? (
            <p role="status" className="bv-type-label text-fg-muted">
              {t("portal.marketing.segments.preview.updating")}
            </p>
          ) : null}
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
        </div>
      )}
    </div>
  );
}
