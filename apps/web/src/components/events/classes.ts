// Class strings of the events UI. A plain module (no "use client"): a server component that builds a class name
// from a string exported by a client module gets a client reference, not the string. `ui.tsx` re-exports them for the
// client components that already import them from there.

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
