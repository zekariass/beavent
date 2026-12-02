import type { Language } from "@beavent/i18n";
import { translator } from "@/lib/i18n";
import type { Clash } from "../class-actions";
import { whenText } from "../when";

/**
 * What a class cannot be held over: the instructor, room or place and what they are already doing, each with when, in
 * the reader's language and calendar. Shown when saving is refused (nothing is saved then).
 */
export function ClashList({
  language,
  clashes,
  zone,
}: {
  language: Language;
  clashes: Clash[];
  zone: string;
}) {
  const t = translator(language);
  const shown = clashes.slice(0, 8);
  return (
    <div role="alert" className="flex flex-col gap-2 border-s-4 border-danger ps-4">
      <p className="bv-type-body font-semibold">{t("events.class.clash.title")}</p>
      <ul className="flex flex-col gap-1">
        {shown.map((c, i) => (
          <li key={`${c.occurrenceId}-${c.subject}-${c.kind}-${i}`} className="bv-type-body">
            {t("events.class.clash.on", {
              subject: t(`events.class.clash.subject.${c.subject}`),
              what: t(`events.class.clash.kind.${c.kind}`, { label: c.label ?? "" }).replace(
                / \(\)$/,
                "",
              ),
              when: `${whenText(c.startsAt, zone, language)}–${whenText(c.endsAt, zone, language).split(" · ").at(-1)}`,
            })}
          </li>
        ))}
      </ul>
      {clashes.length > shown.length ? (
        <p className="bv-type-caption text-fg-muted">
          {t("events.class.clash.more", { count: clashes.length - shown.length })}
        </p>
      ) : null}
    </div>
  );
}
