import Link from "next/link";
import { Icon } from "@/components/Icon";
import type { ReactNode } from "react";

export function PageTitle({ title, subtitle }: { title: string; subtitle?: ReactNode }) {
  return (
    <div className="mb-8 flex flex-col gap-1">
      <h1 className="bv-type-display text-balance">{title}</h1>
      {subtitle && <p className="bv-type-body max-w-3xl text-fg-muted">{subtitle}</p>}
    </div>
  );
}

// Status labels come in four tones. A subtle fill with a `text`-coloured word and a dot in the status colour:
// the status colour alone would fail contrast on its own subtle fill, and colour is never the only signal.
const tones: Record<string, { box: string; dot: string }> = {
  green: { box: "bg-success-subtle text-fg", dot: "bg-success" },
  amber: { box: "bg-warning-subtle text-fg", dot: "bg-warning" },
  red: { box: "bg-danger-subtle text-fg", dot: "bg-danger" },
  grey: { box: "bg-surface text-fg", dot: "bg-fg-muted" },
};

const toneOf = (status: string) =>
  ["VERIFIED", "APPROVED", "ACTIVE", "ACCEPTED", "LIVE", "ENABLED"].includes(status)
    ? "green"
    : [
          "PENDING",
          "PENDING_REVIEW",
          "OPEN",
          "IN_REVIEW",
          "AWAITING_INFO",
          "ONBOARDING",
          "PILOT",
          "BETA",
        ].includes(status)
      ? "amber"
      : ["REJECTED", "SUSPENDED", "CLOSED", "RESTRICTED", "LOCKED"].includes(status)
        ? "red"
        : "grey";

/** "AWAITING_INFO" → "Awaiting info" (the raw code stays available as a tooltip). */
const humanize = (code: string) =>
  code === "PENDING_REVIEW"
    ? "Waiting"
    : code.charAt(0) + code.slice(1).toLowerCase().replace(/_/g, " ");

/** A status label in a tone (the label is always text: colour is never the only signal). */
export function Pill({
  tone,
  children,
  title,
}: {
  tone: keyof typeof tones;
  children: ReactNode;
  title?: string;
}) {
  const look = tones[tone] ?? tones.grey!;
  return (
    <span
      title={title}
      className={`bv-type-caption inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 font-medium whitespace-nowrap ${look.box}`}
    >
      <span aria-hidden className={`size-1.5 rounded-full ${look.dot}`} />
      {children}
    </span>
  );
}

export function Badge({ status }: { status: string }) {
  return (
    <Pill tone={toneOf(status)} title={status}>
      {humanize(status)}
    </Pill>
  );
}

/**
 * A table: rounded outline, tinted header row, hairline dividers; the first column is the row's name. With `stack`, below
 * 768 px each row becomes a block (the name, then one "label  value" line per cell, labels from the `label` of each `Cell`)
 * instead of a wide table that has to be scrolled sideways.
 */
export function Table({
  head,
  children,
  stack,
}: {
  head: string[];
  children: ReactNode;
  stack?: boolean;
}) {
  return (
    <div
      className={`rounded-lg border border-border ${stack ? "md:overflow-x-auto" : "overflow-x-auto"}`}
    >
      <table className={`w-full text-start ${stack ? "max-md:block" : ""}`}>
        <thead
          className={`bv-type-caption bg-surface text-fg-muted ${stack ? "max-md:hidden" : ""}`}
        >
          <tr>
            {head.map((h) => (
              <th key={h} className="px-4 py-3 text-start font-normal">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody
          className={`bv-type-body divide-y divide-border [&_td:first-child]:font-semibold ${
            stack ? "max-md:block [&_tr]:max-md:block [&_tr]:max-md:py-3" : ""
          }`}
        >
          {children}
        </tbody>
      </table>
    </div>
  );
}

export const Cell = ({ children, label }: { children: ReactNode; label?: string }) => (
  <td
    data-label={label}
    className={`px-4 py-3 align-top ${
      label
        ? "max-md:flex max-md:gap-3 max-md:py-1 max-md:before:w-28 max-md:before:shrink-0 max-md:before:font-normal max-md:before:text-fg-muted max-md:before:content-[attr(data-label)]"
        : "max-md:block max-md:py-1"
    }`}
  >
    {children}
  </td>
);

/** A tab link in a row of queues: a text tab with an underline in the primary colour when it is the current one. */
export const tabClass = (current: boolean) =>
  `bv-type-label -mb-px inline-flex min-h-11 items-center border-b-2 px-3 ${
    current
      ? "border-primary font-semibold text-primary"
      : "border-transparent text-fg-muted hover:text-fg"
  }`;

export function Empty({ children }: { children: ReactNode }) {
  return (
    <p className="bv-type-body rounded-lg border border-dashed border-border-strong p-6 text-fg-muted">
      {children}
    </p>
  );
}

export function NextPage({ href }: { href: string | null }) {
  return href ? (
    <Link
      href={href}
      className="bv-type-label mt-4 inline-flex min-h-10 items-center font-semibold text-primary hover:underline"
    >
      Next page
    </Link>
  ) : null;
}

/** The search bar of a list (Figma A-15): a tinted bar with the search icon, the field, and a quiet button. */
export function SearchForm({
  name,
  value,
  placeholder,
  button = "Search",
  id,
}: {
  name: string;
  value?: string;
  placeholder: string;
  button?: string;
  id?: string;
}) {
  return (
    <form
      role="search"
      className="mb-6 flex max-w-3xl items-center gap-3 rounded-xl bg-surface py-1.5 ps-4 pe-1.5 focus-within:outline-2 focus-within:outline-focus"
    >
      <Icon name="search" size={20} className="shrink-0 text-fg-muted" />
      <input
        id={id}
        name={name}
        defaultValue={value}
        placeholder={placeholder}
        aria-label={placeholder}
        className="bv-type-body min-h-11 w-full min-w-0 bg-transparent outline-none placeholder:text-fg-muted"
      />
      <button className="bv-type-label inline-flex min-h-11 shrink-0 items-center rounded-lg border border-border-strong bg-surface-raised px-4 hover:bg-surface-pressed">
        {button}
      </button>
    </form>
  );
}

const dateTime = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Africa/Addis_Ababa",
});

/** Staff times are shown in Addis Ababa time (the launch market); the Ethiopian calendar arrives in step 0.11. */
export const formatInstant = (value?: string | null) =>
  value ? dateTime.format(new Date(value)) : "—";

/** Builds a URL keeping existing search params. */
export function withParams(
  path: string,
  params: Record<string, string | undefined | null>,
): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value) query.set(key, value);
  const text = query.toString();
  return text ? `${path}?${text}` : path;
}
