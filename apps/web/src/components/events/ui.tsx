"use client";

import { useSyncExternalStore, type ReactNode } from "react";

/** One primary action per screen: filled emerald. */
export const primaryClass =
  "bv-type-label inline-flex min-h-12 items-center justify-center rounded-md bg-brand-gradient px-5 text-on-gradient hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:bg-none disabled:bg-surface disabled:text-fg-subtle";
export const secondaryClass =
  "bv-type-label inline-flex min-h-12 items-center justify-center rounded-md border border-border-strong bg-surface-raised px-5 text-fg hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:text-fg-subtle";
/** A text action: the colour is the label, the underline is the affordance (never colour alone). */
export const quietClass =
  "bv-type-label inline-flex min-h-12 items-center self-start text-primary underline underline-offset-4 hover:text-primary-pressed focus-visible:outline-2 focus-visible:outline-focus disabled:text-fg-subtle";
export const quietDangerClass =
  "bv-type-label inline-flex min-h-12 items-center self-start text-danger underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-focus disabled:text-fg-subtle";
export const inputClass =
  "bv-type-body min-h-12 w-full rounded-md border border-border-strong bg-surface-raised px-3 text-fg focus-visible:outline-2 focus-visible:outline-focus";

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
