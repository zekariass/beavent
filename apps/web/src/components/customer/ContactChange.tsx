"use client";

import { createTranslator, type Language } from "@beavent/i18n";
import { defaultDisplayPreferences, formatDualDate, formatDualTime } from "@beavent/calendar";
import { calendarLanguage } from "@beavent/venue";
import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { StepUpCode } from "@/components/customer/StepUpCode";
import {
  inputClass,
  Notice,
  primaryClass,
  quietClass,
  secondaryClass,
} from "@/components/events/ui";
import {
  confirmContactChange,
  startContactChange,
  type ChangeDone,
  type ChangeStarted,
  type Contact,
} from "@/lib/customer/security-actions";

/** Wrong codes the API allows on one code before it is used up (identity `max-attempts`, 5 unless configured otherwise). */
const WRONG_CODES_ALLOWED = 5;

/** "2:05" for the wait before a new code can be asked for. */
const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/**
 * Change the phone number (or add or change the email address) that signs the person in. Three steps, as the API has
 * them: the new value, a fresh code to the number or email they sign in with now (asked for only when the API says so),
 * a code to the NEW value; then what happened, in plain words: other devices signed out, and the 24-hour hold on
 * actions that need a fresh code. Nothing shows as changed before the API confirms.
 */
export function ContactChange({
  language,
  kind,
  current,
}: {
  language: Language;
  kind: Contact;
  current: string | null;
}) {
  const t = createTranslator(language);
  const [value, setValue] = useState("");
  const [challenge, setChallenge] = useState<ChangeStarted | null>(null);
  const [code, setCode] = useState("");
  const [wrongCodes, setWrongCodes] = useState(0);
  const [stepUp, setStepUp] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<(ChangeDone & { target: string }) | null>(null);
  const [now, setNow] = useState<number | null>(null);
  const [pending, start] = useTransition();
  const usedUp = wrongCodes >= WRONG_CODES_ALLOWED;

  // The wait before a new code (the API says when): ticks once a second while it runs.
  useEffect(() => {
    if (!challenge) return;
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, 1000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [challenge]);
  const wait =
    challenge && now !== null
      ? Math.max(0, Math.ceil((Date.parse(challenge.resendAfter) - now) / 1000))
      : 0;

  /** Asks for the code to the new value. A step-up that is not fresh opens the code box; confirming asks again. */
  const request = () => {
    setError(null);
    start(async () => {
      const r = await startContactChange(language, kind, value, current);
      if (r.ok) {
        setChallenge(r.value);
        setCode("");
        setWrongCodes(0);
        setStepUp(false);
      } else if (r.stepUp) setStepUp(true);
      else setError(r.message);
    });
  };

  const confirm = () => {
    if (!challenge) return;
    setError(null);
    start(async () => {
      const r = await confirmContactChange(language, kind, challenge.challengeId, code);
      if (r.ok) return setDone({ ...r.value, target: challenge.target });
      setWrongCodes((n) => n + 1);
      setError(wrongCodes + 1 >= WRONG_CODES_ALLOWED ? t("auth.problem.tooManyTries") : r.message);
    });
  };

  const chooseAnother = () => {
    setChallenge(null);
    setCode("");
    setWrongCodes(0);
    setError(null);
  };

  if (done) {
    const prefs = defaultDisplayPreferences(calendarLanguage(language));
    const heldWhen = done.heldUntil
      ? `${formatDualDate(done.heldUntil, prefs).primary}, ${formatDualTime(done.heldUntil, prefs).primary}`
      : null;
    return (
      <div className="flex max-w-prose flex-col gap-4">
        <h2 className="bv-type-title1 text-fg" role="status">
          {kind === "phone" ? t("account.phone.doneTitle") : t("account.email.doneTitle")}
        </h2>
        <p className="bv-type-body text-fg">
          {kind === "phone"
            ? t("account.phone.doneBody", { phone: done.target })
            : t("account.email.doneBody", { email: done.target })}
        </p>
        <p className="bv-type-body text-fg-muted">
          {t("account.change.otherDevices", { count: done.otherSessionsEnded })}
        </p>
        <p className="bv-type-body text-fg-muted">{t("account.change.notice")}</p>
        <h3 className="bv-type-title2 text-fg">{t("account.change.hold.title")}</h3>
        <Notice tone="info">
          {heldWhen
            ? t("account.change.hold.body", { when: heldWhen })
            : t("account.change.hold.bodyNoTime")}
        </Notice>
        <Link href={`/${language}/account/security`} className={`${primaryClass} self-start`}>
          {t("account.change.done")}
        </Link>
      </div>
    );
  }

  const sentTo = kind === "phone" ? "account.phone.codeSentTo" : "account.email.codeSentTo";
  return (
    <div className="flex max-w-prose flex-col gap-5">
      {challenge ? (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!usedUp && code.trim().length >= 4) confirm();
          }}
        >
          <h2 className="bv-type-title1 text-fg">{t("account.change.codeTitle")}</h2>
          <p className="bv-type-body text-fg-muted">
            {t(sentTo, { destination: challenge.target })}
          </p>
          <label className="flex flex-col gap-1">
            <span className="bv-type-label text-fg">{t("signIn.code.label")}</span>
            <input
              value={code}
              onChange={(e) => setCode(e.target.value)}
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              maxLength={challenge.codeLength}
              aria-invalid={error ? true : undefined}
              className={`${inputClass} bv-numeric max-w-48`}
            />
          </label>
          {error ? (
            <p role="alert" className="bv-type-label text-danger">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={pending || usedUp || code.trim().length < 4}
              className={primaryClass}
            >
              {t("account.change.confirm")}
            </button>
            {wait > 0 ? (
              <span className="bv-type-label bv-numeric text-fg-muted">
                {t("account.change.resendWait", { time: clock(wait) })}
              </span>
            ) : (
              <button type="button" disabled={pending} onClick={request} className={secondaryClass}>
                {t("account.change.resend")}
              </button>
            )}
          </div>
          <button type="button" disabled={pending} onClick={chooseAnother} className={quietClass}>
            {t("account.change.back")}
          </button>
        </form>
      ) : (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (value.trim()) request();
          }}
        >
          <p className="bv-type-body text-fg">
            {kind === "phone" ? t("account.phone.intro") : t("account.email.intro")}
          </p>
          {current ? (
            <div className="flex flex-col gap-0.5">
              <span className="bv-type-caption text-fg-muted">
                {kind === "phone" ? t("account.phone.row") : t("account.email.row")}
              </span>
              <span className="bv-type-body-strong bv-numeric text-fg [overflow-wrap:anywhere]">
                {current}
              </span>
            </div>
          ) : null}
          <label className="flex flex-col gap-1">
            <span className="bv-type-label text-fg">
              {kind === "phone" ? t("account.phone.new") : t("account.email.new")}
            </span>
            <input
              value={value}
              onChange={(e) => setValue(e.target.value)}
              type={kind === "phone" ? "tel" : "email"}
              inputMode={kind === "phone" ? "tel" : "email"}
              autoComplete={kind === "phone" ? "tel" : "email"}
              autoCapitalize="none"
              spellCheck={false}
              aria-invalid={error ? true : undefined}
              aria-describedby="contact-hint"
              className={inputClass}
            />
            <span id="contact-hint" className="bv-type-caption text-fg-muted">
              {kind === "phone" ? t("account.phone.newHint") : t("account.email.newHint")}
            </span>
          </label>
          {error ? (
            <p role="alert" className="bv-type-label text-danger">
              {error}
            </p>
          ) : null}
          <Notice tone="warning">{t("account.change.warning")}</Notice>
          {stepUp ? (
            <StepUpCode
              language={language}
              why={t("account.change.stepUpWhy")}
              onCancel={() => setStepUp(false)}
              onConfirmed={() => {
                setStepUp(false);
                request();
              }}
            />
          ) : (
            <button
              type="submit"
              disabled={pending || value.trim().length === 0}
              className={`${primaryClass} self-start`}
            >
              {t("account.change.continue")}
            </button>
          )}
        </form>
      )}
    </div>
  );
}
