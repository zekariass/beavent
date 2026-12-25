import type { ReactNode } from "react";

// Below 768 px, in a stacked table: the body and its rows are blocks; a cell is a block (the row's name) or, with a
// `data-label`, a line with the label (from the attribute) before the value.
const STACKED =
  "max-md:block [&_tr]:max-md:block [&_tr]:max-md:py-3 [&_td]:max-md:block [&_td]:max-md:py-1 [&_td[data-label]]:max-md:flex [&_td[data-label]]:max-md:gap-3 [&_td[data-label]]:max-md:before:w-28 [&_td[data-label]]:max-md:before:shrink-0 [&_td[data-label]]:max-md:before:font-normal [&_td[data-label]]:max-md:before:text-fg-muted [&_td[data-label]]:max-md:before:content-[attr(data-label)]";

/** One column heading: its words, and `end` to align the column (a number or an amount) to the end. */
export type StackHead = string | { label: string; end?: boolean };

/**
 * A table for the consoles: rounded outline, tinted header row, hairline dividers; the first column is the row's name.
 * Below 768 px (`stack`, the default) each row becomes a block instead of a wide table that has to be scrolled sideways:
 * the name, then one "label  value" line per cell, the labels being the `label` of each `StackCell` (the header row is
 * hidden). Pass `stack={false}` for a table that is allowed to scroll (a grid whose columns are the point, like a rota).
 * `body` adds classes to the body (numbers, for example `bv-numeric`); `dense` narrows the columns after the first.
 */
export function StackTable({
  head,
  children,
  stack = true,
  dense = false,
  body = "",
}: {
  head: StackHead[];
  children: ReactNode;
  stack?: boolean;
  /** Narrower columns after the first, for a grid with many (a week of days). */
  dense?: boolean;
  body?: string;
}) {
  return (
    <div
      className={`rounded-lg border border-border ${stack ? "md:overflow-x-auto" : "overflow-x-auto"}`}
    >
      <table
        className={`w-full text-start ${stack ? "max-md:block" : ""} ${
          dense ? "[&_td:not(:first-child)]:md:px-2 [&_th:not(:first-child)]:md:px-2" : ""
        }`}
      >
        <thead
          className={`bv-type-caption bg-surface text-fg-muted ${stack ? "max-md:hidden" : ""}`}
        >
          <tr>
            {head.map((h) => {
              const { label, end } = typeof h === "string" ? { label: h, end: false } : h;
              return (
                <th
                  key={label}
                  className={`px-4 py-3 font-normal ${end ? "text-end" : "text-start"}`}
                >
                  {label}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody
          className={`bv-type-body divide-y divide-border [&_td:first-child]:font-semibold ${body} ${
            stack ? STACKED : ""
          }`}
        >
          {children}
        </tbody>
      </table>
    </div>
  );
}

/** A cell of a `StackTable`: with a `label` it reads "label  value" in a stacked row; without one it is the row's name. */
export function StackCell({
  children,
  label,
  end = false,
}: {
  children: ReactNode;
  label?: string;
  /** Aligns the value to the end of the column (not of the stacked line, where the label comes first). */
  end?: boolean;
}) {
  return (
    <td data-label={label} className={`px-4 py-3 align-top ${end ? "md:text-end" : ""}`}>
      {children}
    </td>
  );
}
