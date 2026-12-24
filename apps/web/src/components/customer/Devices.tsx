"use client";

import { createTranslator, type Language } from "@beavent/i18n";
import { defaultDisplayPreferences, formatDualDate, formatDualTime } from "@beavent/calendar";
import { calendarLanguage } from "@beavent/venue";
import { useState, useTransition } from "react";
import { Icon } from "@/components/Icon";
import { Notice, primaryClass, secondaryClass } from "@/components/events/ui";
import { loadSessions, signOutDevices, type Session } from "@/lib/customer/security-actions";

type Target = Session | "others";

/**
 * Where the person is signed in: this device first, then the others, each with a way to sign it out behind a
 * confirmation in place (no pop-up), and one action to sign out every other device. Nothing is shown as signed out
 * before the server says so.
 */
export function Devices({
  language,
  initial,
  failed,
}: {
  language: Language;
  initial: Session[] | null;
  failed: string | null;
}) {
  const t = createTranslator(language);
  const prefs = defaultDisplayPreferences(calendarLanguage(language));
  const [sessions, setSessions] = useState<Session[] | null>(initial);
  const [loadError, setLoadError] = useState<string | null>(failed);
  const [target, setTarget] = useState<Target | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const appName = (s: Session) => t(`account.devices.app.${s.clientApp}`);
  const name = (s: Session) => s.deviceLabel ?? appName(s);
  const lastUsed = (s: Session) => {
    const at = s.lastUsedAt ?? s.createdAt;
    // Both calendars and both clocks (DD7): the Ethiopian reading first for Amharic, the international one beside it.
    const date = formatDualDate(at, prefs);
    const time = formatDualTime(at, prefs);
    return t("account.devices.lastUsed", {
      when: `${date.primary} (${date.secondary}), ${time.primary} (${time.secondary})`,
    });
  };
  const detail = (s: Session) => (s.deviceLabel ? `${appName(s)}. ${lastUsed(s)}` : lastUsed(s));

  const reload = () =>
    start(async () => {
      setLoadError(null);
      const r = await loadSessions(language);
      if (r.ok) setSessions(r.value);
      else setLoadError(r.message);
    });

  const signOut = () => {
    if (!target) return;
    const shown = target;
    setProblem(null);
    start(async () => {
      const r = await signOutDevices(
        language,
        shown === "others" ? "others" : { session: shown.id },
      );
      if (!r.ok) return setProblem(r.message);
      setTarget(null);
      setDone(
        shown === "others"
          ? t("account.devices.signedOutOthers")
          : t("account.devices.signedOut", { device: name(shown) }),
      );
      const fresh = await loadSessions(language);
      if (fresh.ok) setSessions(fresh.value);
    });
  };

  if (sessions === null) {
    return (
      <div className="flex flex-col items-start gap-3">
        <Notice tone="danger" alert>
          {loadError ?? t("account.devices.error")}
        </Notice>
        <button type="button" onClick={reload} disabled={pending} className={secondaryClass}>
          {t("action.retry")}
        </button>
      </div>
    );
  }

  const current = sessions.filter((s) => s.current);
  const others = sessions.filter((s) => !s.current);
  const iconOf = (s: Session) => (s.clientApp.endsWith("_APP") ? "device" : "globe");

  const confirm = (title: string, body: string) => (
    <div
      role="group"
      aria-label={title}
      className="flex flex-col gap-3 rounded-lg bg-surface px-4 py-4"
    >
      <p className="bv-type-body-strong text-fg">{title}</p>
      <p className="bv-type-body text-fg-muted">{body}</p>
      {problem ? (
        <p role="alert" className="bv-type-label text-danger">
          {problem}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <button type="button" onClick={signOut} disabled={pending} className={primaryClass}>
          {t("account.devices.signOut")}
        </button>
        <button
          type="button"
          onClick={() => setTarget(null)}
          disabled={pending}
          className={secondaryClass}
        >
          {t("account.devices.cancel")}
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex flex-col gap-6">
      <p className="bv-type-body max-w-prose text-fg-muted">{t("account.devices.intro")}</p>
      {done ? <Notice tone="success">{done}</Notice> : null}
      {current.length > 0 ? (
        <section className="flex flex-col gap-2">
          <h2 className="bv-type-title2 text-fg">{t("account.devices.current")}</h2>
          <ul className="divide-y divide-border border-y border-border">
            {current.map((s) => (
              <li key={s.id} className="flex items-center gap-3 py-3">
                <span aria-hidden="true" className="text-fg-muted">
                  <Icon name={iconOf(s)} />
                </span>
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="bv-type-body text-fg">{name(s)}</span>
                  <span className="bv-type-caption text-fg-muted">{detail(s)}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <section className="flex flex-col gap-2">
        <h2 className="bv-type-title2 text-fg">{t("account.devices.others")}</h2>
        {others.length === 0 ? (
          <p className="bv-type-body text-fg-muted">{t("account.devices.none")}</p>
        ) : (
          <>
            <ul className="divide-y divide-border border-y border-border">
              {others.map((s) => (
                <li key={s.id} className="flex flex-col gap-3 py-3">
                  <div className="flex items-center justify-between gap-3">
                    <span className="flex min-w-0 items-center gap-3">
                      <span aria-hidden="true" className="text-fg-muted">
                        <Icon name={iconOf(s)} />
                      </span>
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <span className="bv-type-body text-fg">{name(s)}</span>
                        <span className="bv-type-caption text-fg-muted">{detail(s)}</span>
                      </span>
                    </span>
                    <button
                      type="button"
                      aria-label={`${t("account.devices.signOut")}. ${name(s)}`}
                      aria-expanded={target !== "others" && target?.id === s.id}
                      onClick={() => {
                        setProblem(null);
                        setDone(null);
                        setTarget(s);
                      }}
                      className={`${secondaryClass} shrink-0`}
                    >
                      {t("account.devices.signOut")}
                    </button>
                  </div>
                  {target && target !== "others" && target.id === s.id
                    ? confirm(t("account.devices.signOutTitle"), t("account.devices.signOutBody"))
                    : null}
                </li>
              ))}
            </ul>
            {others.length > 1 ? (
              <>
                <button
                  type="button"
                  aria-expanded={target === "others"}
                  onClick={() => {
                    setProblem(null);
                    setDone(null);
                    setTarget("others");
                  }}
                  className="bv-type-label inline-flex min-h-12 items-center self-start text-danger underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-focus"
                >
                  {t("account.devices.signOutOthers")}
                </button>
                {target === "others"
                  ? confirm(
                      t("account.devices.signOutOthersTitle"),
                      t("account.devices.signOutOthersBody"),
                    )
                  : null}
              </>
            ) : null}
          </>
        )}
      </section>
    </div>
  );
}
