import type { DualText } from "@beavent/calendar";

/** A day or a time in both conventions: the reader's own first, the other muted under it (DD7). */
export function Dual({
  value,
  className = "",
}: {
  value: DualText | { primary: string; secondary: string | null };
  className?: string;
}) {
  return (
    <span className={`flex flex-col ${className}`}>
      <span className="bv-type-body">{value.primary}</span>
      {value.secondary ? (
        <span className="bv-type-caption text-fg-muted">{value.secondary}</span>
      ) : null}
    </span>
  );
}
