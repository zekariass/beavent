"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import type { Language, MessageKey } from "@beavent/i18n";
import {
  blockerLines,
  canKeepAccount,
  deletionPanel,
  exportPanel,
  privacyDate,
  type PrivacyBlocker,
  type PrivacyOverview,
} from "@beavent/venue";
import {
  Field,
  Notice,
  buttonClass,
  dangerButtonClass,
  inputBaseClass,
  secondaryButtonLargeClass,
  textButtonClass,
} from "@/components/business/ui";
import {
  askForDeletion,
  askForExport,
  exportDownload,
  keepAccount,
  refreshPrivacy,
  sendDataCode,
  setPaused,
  type PrivacyResult,
  type Proof,
} from "@/lib/customer/privacy-actions";
import { useResendWait, waitClock } from "@/components/use-resend-wait";
import { translator } from "@/lib/i18n";

type Step = { action: "export" } | { action: "download"; exportId: string } | { action: "delete" };
type Message = { tone: "success" | "danger" | "info"; text: string } | null;

/** The same day in the other calendar, under a sentence that names it in the reader's own (DD7). */
function Day({ iso, language }: { iso: string; language: Language }) {
  const d = privacyDate(iso, language);
  return <span className="bv-type-caption text-fg-muted">{d.secondary}</span>;
}

/**
 * "Your data" (B6): download a copy, pause, delete. Downloading and deleting ask for a fresh code first; deleting is
 * confirmed, waits the grace period and can be cancelled; what stops a deletion is listed in plain sentences.
 */
export function YourData({ language, initial }: { language: Language; initial: PrivacyOverview }) {
  const t = translator(language);
  const [overview, setOverview] = useState(initial);
  const [step, setStep] = useState<Step | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [refused, setRefused] = useState<PrivacyBlocker[] | null>(null);
  const [messages, setMessages] = useState<Record<"export" | "pause" | "delete", Message>>({
    export: null,
    pause: null,
    delete: null,
  });
  const [online, setOnline] = useState(true);
  const [pending, start] = useTransition();

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  const say = (part: "export" | "pause" | "delete", message: Message) =>
    setMessages((m) => ({ ...m, [part]: message }));

  /** Applies an action's result; false when the code was wrong (the code step stays open). */
  const apply = (
    part: "export" | "pause" | "delete",
    result: PrivacyResult,
    done?: MessageKey,
  ): boolean => {
    if (result.ok) {
      setOverview(result.overview);
      say(part, done ? { tone: "success", text: t(done) } : null);
      return true;
    }
    if (result.problem === "code") return false;
    if (result.problem === "signedOut") {
      window.location.reload();
      return true;
    }
    if (result.problem === "blocked") {
      setRefused(result.blockers ?? []);
      say(part, null);
      return true;
    }
    if (result.problem === "limit") {
      void refreshPrivacy(language).then((r) => r.ok && setOverview(r.overview));
      say(part, null);
      return true;
    }
    say(part, { tone: "danger", text: t(`yourData.${part}.error` as MessageKey) });
    return true;
  };

  const exp = exportPanel(overview);
  const del = deletionPanel(overview);
  const deletionActive =
    del.kind === "scheduled" || del.kind === "postponed" || del.kind === "inProgress";
  const disabled = pending || !online;

  const confirmStep = async (proof: Proof): Promise<boolean> => {
    if (!step) return true;
    if (step.action === "export") {
      const ok = apply("export", await askForExport(language, proof), "yourData.export.queued");
      if (ok) setStep(null);
      return ok;
    }
    if (step.action === "download") {
      const r = await exportDownload(language, step.exportId, proof);
      if (r.ok) {
        setStep(null);
        say("export", { tone: "success", text: t("yourData.export.started") });
        window.location.assign(r.url);
        return true;
      }
      if (r.problem === "code") return false;
      setStep(null);
      if (r.problem === "signedOut") window.location.reload();
      else if (r.problem === "notReady") {
        say("export", { tone: "info", text: t("yourData.export.notReady") });
        void refreshPrivacy(language).then((x) => x.ok && setOverview(x.overview));
      } else say("export", { tone: "danger", text: t("yourData.export.error") });
      return true;
    }
    const ok = apply("delete", await askForDeletion(language, proof));
    if (ok) {
      setStep(null);
      setConfirming(false);
    }
    return ok;
  };

  const askFrom = "askFrom" in exp ? exp.askFrom : undefined;
  const canAsk = "canAsk" in exp && exp.canAsk;

  return (
    <div className="flex flex-col gap-8">
      {!online ? <Notice tone="warning">{t("yourData.offline")}</Notice> : null}

      {/* Download */}
      <section className="flex flex-col gap-3" aria-labelledby="your-data-export">
        <h2 id="your-data-export" className="bv-type-title2 text-fg">
          {t("yourData.export.title")}
        </h2>
        <p className="bv-type-body max-w-prose text-fg-muted">{t("yourData.export.body")}</p>
        {exp.kind === "queued" ? (
          <div className="flex flex-col items-start gap-2">
            <p role="status" className="bv-type-body text-fg">
              {t("yourData.export.queued")}
            </p>
            <button
              type="button"
              disabled={disabled}
              onClick={() =>
                start(async () => {
                  const r = await refreshPrivacy(language);
                  apply("export", r);
                })
              }
              className={textButtonClass}
            >
              {t("yourData.export.refresh")}
            </button>
          </div>
        ) : null}
        {exp.kind === "ready" ? (
          <div className="flex flex-col items-start gap-2">
            <p className="bv-type-body text-fg">
              {exp.until
                ? t("yourData.export.ready", { date: privacyDate(exp.until, language).primary })
                : t("yourData.export.started")}
            </p>
            {exp.until ? <Day iso={exp.until} language={language} /> : null}
            <p className="bv-type-caption text-fg-muted">{t("yourData.export.downloadHint")}</p>
            {step?.action !== "download" ? (
              <button
                type="button"
                disabled={disabled}
                onClick={() => setStep({ action: "download", exportId: exp.exportId })}
                className={deletionActive || step ? secondaryButtonLargeClass : buttonClass}
              >
                {t("yourData.export.download")}
              </button>
            ) : null}
          </div>
        ) : null}
        {exp.kind === "failed" ? (
          <Notice tone="danger">{t("yourData.export.failed")}</Notice>
        ) : null}
        {exp.kind === "expired" ? (
          <p className="bv-type-body text-fg-muted">{t("yourData.export.expired")}</p>
        ) : null}
        {exp.kind !== "queued" && !canAsk && askFrom ? (
          <div className="flex flex-col gap-1">
            <p className="bv-type-body text-fg">
              {t("yourData.export.limit", { date: privacyDate(askFrom, language).primary })}
            </p>
            <Day iso={askFrom} language={language} />
          </div>
        ) : null}
        {exp.kind !== "queued" && canAsk && step?.action !== "export" ? (
          <div>
            <button
              type="button"
              disabled={disabled}
              onClick={() => setStep({ action: "export" })}
              className={secondaryButtonLargeClass}
            >
              {exp.kind === "none" ? t("yourData.export.ask") : t("yourData.export.askAgain")}
            </button>
          </div>
        ) : null}
        {step && step.action !== "delete" ? (
          <CodeStep
            language={language}
            why={t("yourData.export.stepUpWhy")}
            onConfirm={confirmStep}
            onCancel={() => setStep(null)}
          />
        ) : null}
        {messages.export ? (
          <Notice tone={messages.export.tone}>{messages.export.text}</Notice>
        ) : null}
      </section>

      {/* Pause */}
      <section className="flex flex-col gap-3" aria-labelledby="your-data-pause">
        <h2 id="your-data-pause" className="bv-type-title2 text-fg">
          {t("yourData.pause.title")}
        </h2>
        <p className="bv-type-body max-w-prose text-fg-muted">{t("yourData.pause.body")}</p>
        {overview.paused ? (
          <div className="flex flex-col gap-1">
            <p role="status" className="bv-type-body text-fg">
              {deletionActive
                ? t("yourData.pause.byDeletion")
                : t("yourData.pause.on", {
                    date: overview.pausedAt ? privacyDate(overview.pausedAt, language).primary : "",
                  })}
            </p>
            {overview.pausedAt && !deletionActive ? (
              <Day iso={overview.pausedAt} language={language} />
            ) : null}
          </div>
        ) : null}
        {del.kind !== "inProgress" ? (
          <div>
            <button
              type="button"
              disabled={disabled}
              onClick={() =>
                start(async () => {
                  apply("pause", await setPaused(language, !overview.paused));
                })
              }
              className={secondaryButtonLargeClass}
            >
              {overview.paused ? t("yourData.pause.resume") : t("yourData.pause.action")}
            </button>
          </div>
        ) : null}
        {messages.pause ? <Notice tone={messages.pause.tone}>{messages.pause.text}</Notice> : null}
      </section>

      {/* Delete */}
      <section className="flex flex-col gap-3" aria-labelledby="your-data-delete">
        <h2 id="your-data-delete" className="bv-type-title2 text-fg">
          {t("yourData.delete.title")}
        </h2>
        {del.kind === "available" || del.kind === "blocked" ? (
          <>
            <p className="bv-type-body max-w-prose text-fg-muted">
              {t("yourData.delete.body", { days: overview.gracePeriodDays })}
            </p>
            <p className="bv-type-body max-w-prose text-fg-muted">{t("yourData.delete.keeps")}</p>
          </>
        ) : null}
        {del.kind === "blocked" || refused ? (
          <Blockers
            language={language}
            title={t("yourData.delete.blockedTitle")}
            blockers={refused ?? (del.kind === "blocked" ? del.blockers : [])}
          />
        ) : null}
        {del.kind === "scheduled" ? (
          <div className="flex flex-col gap-1">
            <p role="status" className="bv-type-body text-fg">
              {t("yourData.delete.scheduled", {
                date: del.on ? privacyDate(del.on, language).primary : "",
              })}
            </p>
            {del.on ? <Day iso={del.on} language={language} /> : null}
          </div>
        ) : null}
        {del.kind === "postponed" ? (
          <>
            <p role="status" className="bv-type-body text-fg">
              {t("yourData.delete.postponed", {
                date: del.on ? privacyDate(del.on, language).primary : "",
              })}
            </p>
            <Blockers language={language} blockers={del.blockers} />
          </>
        ) : null}
        {del.kind === "inProgress" ? (
          <p role="status" className="bv-type-body text-fg">
            {t("yourData.delete.inProgress")}
          </p>
        ) : null}
        {canKeepAccount(del) ? (
          <div>
            <button
              type="button"
              disabled={disabled}
              onClick={() =>
                start(async () => {
                  apply("delete", await keepAccount(language), "yourData.delete.cancelled");
                })
              }
              className={step ? secondaryButtonLargeClass : buttonClass}
            >
              {t("yourData.delete.keep")}
            </button>
          </div>
        ) : null}
        {del.kind === "available" && !refused && !confirming ? (
          <div>
            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                say("delete", null);
                setConfirming(true);
              }}
              className={`${secondaryButtonLargeClass} text-danger`}
            >
              {t("yourData.delete.action")}
            </button>
          </div>
        ) : null}
        {confirming && step?.action !== "delete" ? (
          <div
            role="group"
            aria-labelledby="your-data-confirm"
            className="flex max-w-prose flex-col gap-3 rounded-lg bg-danger-subtle p-4"
          >
            <p id="your-data-confirm" className="bv-type-body-strong text-fg">
              {t("yourData.delete.confirmTitle")}
            </p>
            <p className="bv-type-body text-fg">
              {t("yourData.delete.confirmBody", { days: overview.gracePeriodDays })}
            </p>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                disabled={disabled}
                onClick={() => setStep({ action: "delete" })}
                className={dangerButtonClass}
              >
                {t("yourData.delete.confirm")}
              </button>
              <button
                type="button"
                onClick={() => setConfirming(false)}
                className={textButtonClass}
              >
                {t("yourData.delete.notNow")}
              </button>
            </div>
          </div>
        ) : null}
        {step?.action === "delete" ? (
          <CodeStep
            language={language}
            why={t("yourData.delete.stepUpWhy")}
            onConfirm={confirmStep}
            onCancel={() => {
              setStep(null);
              setConfirming(false);
            }}
          />
        ) : null}
        {messages.delete ? (
          <Notice tone={messages.delete.tone}>{messages.delete.text}</Notice>
        ) : null}
      </section>
    </div>
  );
}

function Blockers({
  language,
  title,
  blockers,
}: {
  language: Language;
  title?: string;
  blockers: PrivacyBlocker[];
}) {
  const t = translator(language);
  const lines = blockerLines(blockers, t);
  return (
    <div className="flex max-w-prose flex-col gap-2 rounded-lg bg-warning-subtle p-4">
      {title ? <p className="bv-type-body-strong text-fg">{title}</p> : null}
      <p className="bv-type-body text-fg">{t("yourData.delete.blockedBody")}</p>
      <ul className="flex list-disc flex-col gap-1 ps-5">
        {lines.map((line, i) => (
          <li key={i} className="bv-type-body text-fg">
            {line}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The fresh code: sent as soon as it shows, where it went, the code, Confirm. A wrong code keeps it open with a line
 * saying so; Cancel leaves the action undone.
 */
function CodeStep({
  language,
  why,
  onConfirm,
  onCancel,
}: {
  language: Language;
  why: string;
  onConfirm: (proof: Proof) => Promise<boolean>;
  onCancel: () => void;
}) {
  const t = translator(language);
  const [sent, setSent] = useState<{ challengeId: string; sentTo: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [pending, start] = useTransition();
  const started = useRef(false);
  const input = useRef<HTMLInputElement>(null);

  // A code went to this number a moment ago (the person has just signed in): the API says to wait. The wait counts down
  // here and the code is asked for again by itself when it ends.
  const asked = useRef<() => void>(() => {});
  const wait = useResendWait(() => asked.current());
  const { begin: beginWait, clear: clearWait } = wait;

  const send = useCallback(
    () =>
      start(async () => {
        setProblem(null);
        const r = await sendDataCode(language);
        if (r.ok) {
          clearWait();
          setSent({ challengeId: r.challengeId, sentTo: r.sentTo });
          setCode("");
        } else if (r.problem === "signedOut") window.location.reload();
        else if (!(r.problem === "wait" && beginWait(r.seconds)))
          setProblem(
            t(r.problem === "noContact" ? "yourData.code.noContact" : "yourData.code.sendError"),
          );
      }),
    [language, beginWait, clearWait, t],
  );
  useEffect(() => {
    asked.current = send;
  }, [send]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    send();
  }, [send]);

  useEffect(() => {
    if (sent) input.current?.focus();
  }, [sent]);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!sent || !code.trim()) return;
        start(async () => {
          const ok = await onConfirm({ challengeId: sent.challengeId, code: code.trim() });
          if (!ok) setProblem(t("yourData.code.wrong"));
        });
      }}
      className="flex max-w-prose flex-col gap-3 rounded-lg bg-surface p-4"
    >
      <p className="bv-type-body text-fg">{why}</p>
      {wait.waiting ? (
        <p role="status" className="bv-type-label bv-numeric text-fg-muted">
          {t("mobile.stepUp.wait", { time: waitClock(wait.seconds) })}
        </p>
      ) : null}
      {sent ? (
        <>
          <p role="status" className="bv-type-label text-fg">
            {t("yourData.code.sentTo", { destination: sent.sentTo })}
          </p>
          <Field label={t("yourData.code.label")}>
            <input
              ref={input}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{4,8}"
              required
              className={`${inputBaseClass} w-full max-w-48`}
            />
          </Field>
        </>
      ) : null}
      {problem ? (
        <p role="alert" className="bv-type-label text-danger">
          {problem}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        {sent ? (
          <button type="submit" disabled={pending || !code.trim()} className={buttonClass}>
            {t("yourData.code.confirm")}
          </button>
        ) : null}
        <button
          type="button"
          disabled={pending || wait.waiting}
          onClick={send}
          className={textButtonClass}
        >
          {t("yourData.code.send")}
        </button>
        <button type="button" onClick={onCancel} className={textButtonClass}>
          {t("yourData.code.cancel")}
        </button>
      </div>
    </form>
  );
}
