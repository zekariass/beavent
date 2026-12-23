import type { Language } from "@beavent/i18n";
import { stamp } from "@/lib/ops/format";

/** A moment in time: date in the reader's calendar, the other calendar muted, 24-hour clock. */
export function Stamp({
  value,
  language,
  empty = "—",
}: {
  value?: string | null;
  language: Language;
  empty?: string;
}) {
  if (!value) return <>{empty}</>;
  const s = stamp(value, language);
  return (
    <span>
      {s.date} · {s.time}
      <span className="bv-type-caption block text-fg-muted">{s.other}</span>
    </span>
  );
}
