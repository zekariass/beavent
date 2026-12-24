"use client";

import { useSyncExternalStore, type ReactNode } from "react";

export { inputClass, primaryClass, quietClass, quietDangerClass, secondaryClass } from "./classes";

/** Whether the browser says it is online (server and first render say yes, so nothing differs on hydration). */
export function useOnline(): boolean {
  return useSyncExternalStore(
    (notify) => {
      window.addEventListener("online", notify);
      window.addEventListener("offline", notify);
      return () => {
        window.removeEventListener("online", notify);
        window.removeEventListener("offline", notify);
      };
    },
    () => navigator.onLine,
    () => true,
  );
}

const tones = {
  danger: "bg-danger-subtle",
  info: "bg-info-subtle",
  success: "bg-success-subtle",
  warning: "bg-warning-subtle",
} as const;

/** A message with its own words; colour is only the fill (text stays `fg`, the status is in the words). */
export function Notice({
  tone,
  alert,
  children,
}: {
  tone: keyof typeof tones;
  /** Errors interrupt (`role="alert"`); everything else is a polite status. */
  alert?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      role={alert ? "alert" : "status"}
      className={`bv-type-body flex flex-col items-start gap-2 rounded-lg px-4 py-3 text-fg ${tones[tone]}`}
    >
      {children}
    </div>
  );
}

const chipTones = {
  danger: "bg-danger-subtle text-fg",
  warning: "bg-warning-subtle text-fg",
  neutral: "bg-surface text-fg-muted",
} as const;

/** A short state of a thing ("Sold out", "Only 8 left") beside its name: the words say it, the fill only helps. */
export function StatusChip({
  tone,
  children,
}: {
  tone: keyof typeof chipTones;
  children: ReactNode;
}) {
  return (
    <span
      className={`bv-type-caption inline-flex items-center rounded-full px-2.5 py-0.5 ${chipTones[tone]}`}
    >
      {children}
    </span>
  );
}

export const bar = "rounded-lg bg-surface motion-safe:animate-pulse";
