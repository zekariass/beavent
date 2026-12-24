import type { GridCell } from "@beavent/venue/vendors-console";

/** The colours of a day by what it is: booked, fully booked and closed each differ by more than colour (a count, a stroke). */
export const dayTone = (kind: GridCell["kind"]): string =>
  kind === "full"
    ? "border-primary bg-primary text-on-primary"
    : kind === "booked"
      ? "border-primary bg-primary-subtle text-fg"
      : kind === "closed"
        ? "border-border bg-surface-pressed text-fg-muted"
        : "border-border bg-surface-raised text-fg";

/** The look of one day of the grid. */
export function dayClass(cell: Pick<GridCell, "kind" | "today" | "past">): string {
  return `flex min-h-14 w-full flex-col items-center justify-center gap-0.5 rounded-lg border ${dayTone(cell.kind)} ${
    cell.today ? "outline-2 -outline-offset-2 outline-fg" : ""
  } ${cell.past ? "opacity-60" : ""}`;
}
