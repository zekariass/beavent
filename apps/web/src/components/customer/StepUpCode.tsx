"use client";

import { createTranslator, type Language } from "@beavent/i18n";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { inputClass, Notice, primaryClass, secondaryClass } from "@/components/events/ui";
import { useResendWait, waitClock } from "@/components/use-resend-wait";
import { confirmStepUp, sendStepUpCode } from "@/lib/customer/security-actions";

/**
 * The fresh one-time code a sensitive action asks for (docs/03 §2.6): sent to the phone or email the person signs in
 * with now as soon as this appears, then typed here. With the right code the session is replaced by the short-lived
 * step-up session (the cookies are rewritten by the server) and `onConfirmed` runs: the page sends the same request
 * again, which now goes through. Nothing is done until the code is confirmed.
 */
export function StepUpCode({
  language,
  why,
  onConfirmed,
  onCancel,
}: {
  language: Language;
  /** Why this action asks, in the words of the action. */
  why: string;
  onConfirmed: () => void;
  onCancel: () => void;
}) {
  const t = createTranslator(language);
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

  const send = useCallback(() => {
    setProblem(null);
    start(async () => {
      const r = await sendStepUpCode(language);
      if (r.ok) {
        clearWait();
        setSent(r.value);
        setCode("");
      } else if (!(r.retryAfterSeconds && beginWait(r.retryAfterSeconds))) setProblem(r.message);
    });
  }, [language, beginWait, clearWait]);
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

  const confirm = () => {
    if (!sent) return;
    setProblem(null);
    start(async () => {
      const r = await confirmStepUp(language, sent.challengeId, code);
      if (r.ok) onConfirmed();
      else setProblem(r.message);
    });
  };

  return (
    <div
      role="group"
      aria-label={t("mobile.stepUp.title")}
      className="flex flex-col gap-3 rounded-lg bg-warning-subtle p-4"
    >
      <p className="bv-type-body-strong text-fg">{t("mobile.stepUp.title")}</p>
      <p className="bv-type-body text-fg">{why}</p>
      {wait.waiting ? (
        <p role="status" className="bv-type-label bv-numeric text-fg-muted">
          {t("mobile.stepUp.wait", { time: waitClock(wait.seconds) })}
        </p>
      ) : null}
      {pending && !sent && !wait.waiting ? (
        <p role="status" className="bv-type-label text-fg-muted">
          {t("mobile.stepUp.sending")}
        </p>
      ) : null}
      {sent ? (
        <>
          <p role="status" className="bv-type-label text-fg">
            {t("mobile.stepUp.sent", { to: sent.sentTo })}
          </p>
          <label className="flex flex-col gap-1">
            <span className="bv-type-label text-fg">{t("mobile.stepUp.code")}</span>
            <input
              ref={input}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{4,8}"
              className={`${inputClass} max-w-48`}
            />
          </label>
        </>
      ) : null}
      {problem ? (
        <Notice tone="danger" alert>
          {problem}
        </Notice>
      ) : null}
      <div className="flex flex-wrap gap-3">
        {sent ? (
          <button
            type="button"
            disabled={pending || code.trim().length < 4}
            onClick={confirm}
            className={primaryClass}
          >
            {t("mobile.stepUp.confirm")}
          </button>
        ) : null}
        {sent || problem || wait.waiting ? (
          <button
            type="button"
            disabled={pending || wait.waiting}
            onClick={send}
            className={secondaryClass}
          >
            {sent || wait.waiting ? t("mobile.stepUp.resend") : t("mobile.stepUp.retry")}
          </button>
        ) : null}
        <button type="button" onClick={onCancel} className={secondaryClass}>
          {t("mobile.stepUp.close")}
        </button>
      </div>
    </div>
  );
}
