import { formatDisplay, money, toPlainAmount } from "@beavent/money";
import type { ReactNode } from "react";

// Partner-portal primitives on Beavent tokens (Figma "Web · Business & organizer console"). Desktop density: 48 px
// fields and buttons; colours, radii and type roles come from @beavent/ui/tokens.css.

/** Input look without a width; combine with a width class (two width utilities on one element conflict). */
export const inputBaseClass =
  "min-h-12 rounded-lg border border-border-strong bg-surface-raised px-4 py-2 text-base text-fg placeholder:text-fg-muted outline-none focus-visible:outline-none focus:border-primary focus:ring-1 focus:ring-primary aria-[invalid=true]:border-danger";
export const inputClass = `${inputBaseClass} w-full`;
/** The one main action of a screen: the brand gradient (the global `.bg-brand-gradient:disabled` rule dims it). */
export const buttonClass =
  "inline-flex min-h-12 items-center justify-center gap-2 rounded-lg bg-brand-gradient px-5 font-semibold text-on-gradient hover:opacity-90";
/** A destructive main action: solid danger, never the gradient. */
export const dangerButtonClass =
  "inline-flex min-h-12 items-center justify-center rounded-lg bg-danger px-5 font-semibold text-on-danger hover:opacity-90 disabled:opacity-50";
/** Outline button (Secondary). */
export const secondaryButtonClass =
  "inline-flex min-h-10 items-center justify-center rounded-lg border border-border-strong bg-surface-raised px-4 text-sm font-medium text-fg hover:bg-surface disabled:text-fg-subtle";
/** Secondary at the primary button's size, for a pair of page-level actions. */
export const secondaryButtonLargeClass =
  "inline-flex min-h-12 items-center justify-center rounded-lg border border-border-strong bg-surface-raised px-5 font-semibold text-fg hover:bg-surface disabled:text-fg-subtle";
/** Text action (Tertiary): primary-coloured, no fill. */
export const textButtonClass =
  "inline-flex min-h-10 items-center font-semibold text-primary hover:underline disabled:text-fg-subtle disabled:hover:no-underline";
export const dangerTextButtonClass =
  "inline-flex min-h-10 items-center font-semibold text-danger hover:underline";
/** Rows of a list: hairline dividers, no outer card (DD9). */
export const listClass = "divide-y divide-border border-y border-border";
export const rowLinkClass =
  "flex min-h-14 items-center justify-between gap-4 px-3 py-3 hover:bg-surface";
/** A table: rounded outline, tinted header row, hairline row dividers. */
export const tableWrapClass = "overflow-hidden rounded-lg border border-border";
export const tableHeadClass = "bv-type-caption bg-surface text-fg-muted";
/** A choice shown as a chip (wrap a visually hidden radio or checkbox: `<label class=chipClass><input class="sr-only">`). */
export const chipClass =
  "bv-type-label inline-flex min-h-10 cursor-pointer items-center rounded-full border border-border bg-surface-raised px-4 text-fg hover:bg-surface has-[:checked]:border-primary has-[:checked]:bg-primary-subtle has-[:checked]:text-primary has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus";
/** A choice shown as a chip that is a link (a filter that changes the page's address). */
export const chipLinkClass = (current: boolean) =>
  `bv-type-label inline-flex min-h-10 items-center rounded-full border px-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus ${
    current
      ? "border-primary bg-primary-subtle text-primary"
      : "border-border bg-surface-raised text-fg hover:bg-surface"
  }`;
/** A native checkbox shown as a switch (an `appearance-none` input with this class). */
export const switchClass =
  "relative h-8 w-13 shrink-0 cursor-pointer appearance-none rounded-full bg-border-strong transition-colors checked:bg-primary after:absolute after:start-1 after:top-1 after:size-6 after:rounded-full after:bg-surface-raised after:transition-[inset-inline-start] checked:after:start-6 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";

/** A native radio drawn as a ring with a dot. */
export const radioClass =
  "size-6 shrink-0 cursor-pointer appearance-none rounded-full border-2 border-border-strong bg-surface-raised checked:border-primary checked:bg-primary checked:shadow-[inset_0_0_0_4px_var(--bv-color-surface-raised)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";

/** A tab in a row of tabs: primary text and a primary underline when it is the current one. */
export const tabLinkClass = (current: boolean) =>
  `bv-type-label -mb-px inline-flex min-h-11 shrink-0 items-center border-b-2 px-3 ${
    current
      ? "border-primary font-semibold text-primary"
      : "border-transparent text-fg-muted hover:text-fg"
  }`;

/** A screen's heading: serif display title, a muted line under it and the page's one main action at the end. */
export function PageHeader({
  title,
  subtitle,
  action,
  back,
}: {
  title: string;
  subtitle?: ReactNode;
  action?: ReactNode;
  back?: ReactNode;
}) {
  return (
    <header className="flex flex-col gap-3">
      {back}
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 flex-1 basis-80 flex-col gap-1">
          <h1 className="bv-type-display text-balance">{title}</h1>
          {subtitle ? <p className="bv-type-body text-fg-muted">{subtitle}</p> : null}
        </div>
        {action}
      </div>
    </header>
  );
}

const statusTones = {
  neutral: "bg-surface text-fg",
  success: "bg-success-subtle text-fg",
  warning: "bg-warning-subtle text-fg",
  danger: "bg-danger-subtle text-fg",
  info: "bg-info-subtle text-fg",
} as const;
const statusDots = {
  neutral: "bg-fg-muted",
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
  info: "bg-info",
} as const;
export type StatusTone = keyof typeof statusTones;

/** A status label: a dot and a word on a subtle fill (colour is never the only signal: the word says it). */
export function StatusLabel({ tone, children }: { tone: StatusTone; children: ReactNode }) {
  return (
    <span
      className={`bv-type-caption inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 font-medium whitespace-nowrap ${statusTones[tone]}`}
    >
      <span aria-hidden className={`size-1.5 rounded-full ${statusDots[tone]}`} />
      {children}
    </span>
  );
}

const noticeTones = {
  info: "bg-info-subtle",
  success: "bg-success-subtle",
  warning: "bg-warning-subtle",
  danger: "bg-danger-subtle",
} as const;

/** A notice: a subtle fill in a status tone; the text carries the meaning. */
export function Notice({
  tone = "info",
  children,
}: {
  tone?: keyof typeof noticeTones;
  children: ReactNode;
}) {
  return (
    <div
      role={tone === "danger" ? "alert" : undefined}
      className={`bv-type-body rounded-lg px-4 py-3 text-fg ${noticeTones[tone]}`}
    >
      {children}
    </div>
  );
}

/** A row's trailing chevron (points the reading direction, so it flips in right-to-left scripts). */
export function Chevron() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      className="size-5 shrink-0 fill-none stroke-fg-muted stroke-[1.75] rtl:rotate-180"
    >
      <path d="m9 6 6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <label className="flex flex-col gap-2">
      <span className="bv-type-label">{label}</span>
      {children}
      {hint && <span className="bv-type-caption text-fg-muted">{hint}</span>}
    </label>
  );
}

/** A form or content section: title2 heading and content; no border or background (DD9). */
export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="bv-type-title2">{title}</h2>
      {children}
    </section>
  );
}

/** A checklist row: a round mark (done, or not yet) and the words. */
export function CheckRow({
  done,
  children,
  trailing,
}: {
  done: boolean;
  children: ReactNode;
  trailing?: ReactNode;
}) {
  return (
    <li className="flex min-h-16 items-center gap-4 py-3">
      <span
        aria-hidden
        className={`flex size-10 shrink-0 items-center justify-center rounded-full ${
          done ? "bg-success-subtle" : "bg-surface"
        }`}
      >
        <svg
          viewBox="0 0 24 24"
          className={`size-5 fill-none stroke-[1.75] ${done ? "stroke-success" : "stroke-fg-muted"}`}
        >
          {done ? (
            <path d="m5 12.5 4.5 4.5L19 7.5" strokeLinecap="round" strokeLinejoin="round" />
          ) : (
            <path d="M6 12h12" strokeLinecap="round" />
          )}
        </svg>
      </span>
      <span className="bv-type-body min-w-0 flex-1">{children}</span>
      {trailing}
    </li>
  );
}

/** One choice from a few, as rows: label and a line of help on the left, the radio on the end. */
export function RadioRows({
  legend,
  name,
  options,
  defaultValue,
}: {
  legend: string;
  name: string;
  options: readonly { value: string; label: string; hint?: string }[];
  defaultValue?: string;
}) {
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="bv-type-title2 mb-3">{legend}</legend>
      <div className="divide-y divide-border border-b border-border">
        {options.map((o) => (
          <label
            key={o.value}
            className="flex min-h-14 cursor-pointer items-center justify-between gap-4 py-3"
          >
            <span className="flex flex-col">
              <span className="bv-type-body">{o.label}</span>
              {o.hint ? <span className="bv-type-caption text-fg-muted">{o.hint}</span> : null}
            </span>
            <input
              type="radio"
              name={name}
              value={o.value}
              defaultChecked={o.value === defaultValue}
              className={radioClass}
            />
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** A native checkbox drawn as a rounded square with a tick (the tick is an icon over the input, in the on-primary colour). */
export function CheckBox({
  name,
  value,
  checked,
  defaultChecked,
  onChange,
  disabled,
}: {
  name: string;
  value?: string;
  checked?: boolean;
  defaultChecked?: boolean;
  onChange?: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <span className="relative inline-flex size-6 shrink-0">
      <input
        type="checkbox"
        name={name}
        value={value}
        checked={checked}
        defaultChecked={defaultChecked}
        disabled={disabled}
        onChange={onChange ? (e) => onChange(e.target.checked) : undefined}
        className="peer size-6 cursor-pointer appearance-none rounded-md border-2 border-border-strong bg-surface-raised checked:border-primary checked:bg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      />
      <svg
        aria-hidden
        viewBox="0 0 24 24"
        className="pointer-events-none absolute inset-0 m-auto hidden size-4 fill-none stroke-on-primary stroke-[3] peer-checked:block"
      >
        <path d="m5 12.5 4.5 4.5L19 7.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}

/** Some choices from a few, as rows: label and a line of help on the left, the checkbox on the end. */
export function CheckRows({
  legend,
  hint,
  name,
  options,
  values,
  onChange,
}: {
  legend: string;
  hint?: string;
  name: string;
  options: readonly { value: string; label: string; hint?: string }[];
  values: readonly string[];
  onChange: (value: string, checked: boolean) => void;
}) {
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="bv-type-title2">{legend}</legend>
      {hint ? <p className="bv-type-body text-fg-muted">{hint}</p> : null}
      <div className="divide-y divide-border border-y border-border">
        {options.map((o) => (
          <label
            key={o.value}
            className="flex min-h-14 cursor-pointer items-center justify-between gap-4 py-3"
          >
            <span className="flex flex-col">
              <span className="bv-type-body">{o.label}</span>
              {o.hint ? <span className="bv-type-caption text-fg-muted">{o.hint}</span> : null}
            </span>
            <CheckBox
              name={name}
              value={o.value}
              defaultChecked={values.includes(o.value)}
              onChange={(checked) => onChange(o.value, checked)}
            />
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** One choice from a few, shown as chips (native radios inside, so keyboard and form posts work unchanged). */
export function ChipGroup({
  legend,
  name,
  options,
  defaultValue,
  required,
}: {
  legend: string;
  name: string;
  options: readonly { value: string; label: string }[];
  defaultValue?: string;
  required?: boolean;
}) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="bv-type-label mb-2">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <label key={o.value} className={chipClass}>
            <input
              type="radio"
              name={name}
              value={o.value}
              defaultChecked={o.value === defaultValue}
              required={required}
              className="sr-only"
            />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function FormMessage({ error, done }: { error?: string; done?: string }) {
  if (error) {
    return (
      <p role="alert" className="bv-type-label text-danger">
        {error}
      </p>
    );
  }
  return done ? (
    <p role="status" className="bv-type-label text-success">
      {done}
    </p>
  ) : null;
}

/** Plain amount for inputs ("1500", "1500.50") — exact, from minor units. */
export const toBirr = (minor: number, currency = "ETB") => toPlainAmount(money(minor, currency));

/** Display price ("Br 1,500", "ብር 49.50") for the UI language. */
export const formatPrice = (minor: number, currency: string, language: string) =>
  formatDisplay(money(minor, currency), language);
