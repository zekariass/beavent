import type { ReactNode } from "react";

/** Labelled facts as rows with hairline dividers (the value on the end, the label on the start): no card (DD9). */
export function Facts({
  rows,
}: {
  rows: readonly { label: string; hint?: string; value: ReactNode; strong?: boolean }[];
}) {
  return (
    <dl className="divide-y divide-border border-y border-border">
      {rows.map((row) => (
        <div
          key={row.label}
          className="flex min-h-14 flex-wrap items-center justify-between gap-x-6 gap-y-1 py-3"
        >
          <dt className="flex min-w-0 flex-col">
            <span className="bv-type-body">{row.label}</span>
            {row.hint ? <span className="bv-type-caption text-fg-muted">{row.hint}</span> : null}
          </dt>
          <dd className={`bv-type-body min-w-0 text-end ${row.strong ? "font-semibold" : ""}`}>
            {row.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
