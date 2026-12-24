import type { Language } from "@beavent/i18n";
import { calendarFileUrl, googleCalendarUrl } from "@/lib/calendar-link";
import { translator } from "@/lib/i18n";

const link =
  "bv-type-label inline-flex min-h-12 items-center text-primary underline underline-offset-4 hover:text-primary-pressed focus-visible:outline-2 focus-visible:outline-focus";

/**
 * "Add to calendar": the `.ics` file (works in every calendar app, signed and short-lived: the page is rendered at
 * request time so the link is fresh) and Google Calendar. Without a file link (the visit is over or was cancelled)
 * nothing is offered.
 */
export function AddToCalendar({
  language,
  calendarPath,
  entry,
}: {
  language: Language;
  calendarPath: string | undefined;
  entry: { title: string; start: string; end: string; where?: string; details?: string };
}) {
  if (!calendarPath) return null;
  const t = translator(language);
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
      <span className="bv-type-label inline-flex min-h-12 items-center text-fg">
        {t("wallet.pass.calendar")}
      </span>
      <a href={calendarFileUrl(calendarPath, language)} className={link}>
        {t("web.calendar.file")}
      </a>
      <a href={googleCalendarUrl(entry)} target="_blank" rel="noreferrer noopener" className={link}>
        {t("web.calendar.google")}
      </a>
    </div>
  );
}
