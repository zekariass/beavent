/**
 * "Add to calendar" links. The file is the API's signed `.ics` (`calendarPath` of the appointment or ticket: relative
 * to the API's public address, ask the page again for a fresh link). The other is Google Calendar's "new event"
 * address. Times are UTC instants, so the entry lands right in any calendar zone.
 */
const API_PUBLIC = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8080").replace(/\/+$/, "");

/** The address of the calendar file, in the reader's language (the file's title and note are written in it). */
export function calendarFileUrl(calendarPath: string, language: string): string {
  return `${API_PUBLIC}${calendarPath}${calendarPath.includes("?") ? "&" : "?"}lang=${language === "am" ? "am" : "en"}`;
}

const stamp = (instant: string) =>
  new Date(instant)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");

export function googleCalendarUrl(entry: {
  title: string;
  start: string;
  end: string;
  where?: string;
  details?: string;
}): string {
  const query = new URLSearchParams({
    action: "TEMPLATE",
    text: entry.title,
    dates: `${stamp(entry.start)}/${stamp(entry.end)}`,
  });
  if (entry.where) query.set("location", entry.where);
  if (entry.details) query.set("details", entry.details);
  return `https://calendar.google.com/calendar/render?${query.toString()}`;
}
