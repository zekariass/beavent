"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Language } from "@beavent/i18n";
import { translator } from "@/lib/i18n";
import { useResendWait, waitClock } from "@/components/use-resend-wait";
import { Field, inputClass, secondaryButtonClass } from "./ui";
import { requestStepUpCode } from "./step-up-actions";

export interface Proof {
  challengeId: string;
  code: string;
}

/**
 * The fresh one-time code a sensitive action asks for (docs/03 §2.6): it sends the code as soon as it appears, shows
 * where it went, takes the code, and can send a new one. Inside a form it adds the fields `challengeId` and `code` to
 * what the form submits; outside one the parent reads them through `onProof` (null until a code was sent and typed).
 * A wrong or expired code comes back from the action as an error the parent shows next to this.
 */
export function StepUpFields({
  language,
  why,
  onProof,
  onCancel,
}: {
  language: Language;
  /** Why this action asks, in the words of the action. */
  why: string;
  onProof?: (proof: Proof | null) => void;
  /** Lets the person leave without a code (the action stays undone). */
  onCancel?: () => void;
}) {
  const t = translator(language);
  const [sent, setSent] = useState<{ challengeId: string; sentTo: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [code, setCode] = useState("");
  const started = useRef(false);
  const input = useRef<HTMLInputElement>(null);

  // A code went to this number a moment ago (the person has just signed in): the API says to wait. The wait counts down
  // here and the code is asked for again by itself when it ends.
  const asked = useRef<() => void>(() => {});
  const wait = useResendWait(() => asked.current());
  const { begin: beginWait, clear: clearWait } = wait;

  const send = useCallback(async () => {
    setSending(true);
    setProblem(null);
    const r = await requestStepUpCode(language);
    if ("error" in r) {
      if (!(r.wait && beginWait(r.wait))) setProblem(r.error);
    } else {
      clearWait();
      setSent(r);
      setCode("");
    }
    setSending(false);
  }, [language, beginWait, clearWait]);
  useEffect(() => {
    asked.current = () => void send();
  }, [send]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void send();
  }, [send]);

  useEffect(() => {
    if (sent) input.current?.focus();
  }, [sent]);

  useEffect(() => {
    onProof?.(sent && code.trim() ? { challengeId: sent.challengeId, code: code.trim() } : null);
  }, [sent, code, onProof]);

  return (
    <div
      role="group"
      aria-label={t("events.ops.export.codeTitle")}
      className="flex flex-col gap-3 rounded-lg bg-warning-subtle p-4"
    >
      <p className="bv-type-body font-semibold">{t("events.ops.export.codeTitle")}</p>
      <p className="bv-type-caption text-fg-muted">{why}</p>
      {wait.waiting ? (
        <p role="status" className="bv-type-label bv-numeric text-fg-muted">
          {t("mobile.stepUp.wait", { time: waitClock(wait.seconds) })}
        </p>
      ) : null}
      {sending && !wait.waiting ? (
        <p role="status" className="bv-type-label text-fg-muted">
          {t("events.ops.export.sending")}
        </p>
      ) : null}
      {sent ? (
        <>
          <input type="hidden" name="challengeId" value={sent.challengeId} />
          <p role="status" className="bv-type-label">
            {t("events.ops.export.sent", { to: sent.sentTo })}
          </p>
          <Field label={t("events.ops.export.code")}>
            <input
              ref={input}
              name="code"
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{4,8}"
              className={`${inputClass} max-w-48`}
            />
          </Field>
        </>
      ) : null}
      {problem ? (
        <p role="alert" className="bv-type-label text-danger">
          {problem}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3">
        {sent || problem || wait.waiting ? (
          <button
            type="button"
            disabled={sending || wait.waiting}
            onClick={() => void send()}
            className={secondaryButtonClass}
          >
            {problem && !sent && !wait.waiting
              ? t("events.ops.export.retry")
              : t("events.ops.export.resend")}
          </button>
        ) : null}
        {onCancel ? (
          <button
            type="button"
            onClick={onCancel}
            className="bv-type-label inline-flex min-h-9 items-center px-2 text-primary hover:underline focus-visible:outline-2 focus-visible:outline-focus"
          >
            {t("events.ops.export.cancel")}
          </button>
        ) : null}
      </div>
    </div>
  );
}
