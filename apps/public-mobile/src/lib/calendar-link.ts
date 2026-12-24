/**
 * "Add to calendar" without a native calendar module: a link that opens the person's calendar with the event filled in
 * (the phone hands it to its calendar app or the browser). Times are UTC instants, so the zone never matters.
 */
export function calendarUrl(event: {
  title: string;
  start: string;
  end: string;
  location?: string;
  details?: string;
}): string {
  const stamp = (iso: string) =>
    new Date(iso)
      .toISOString()
      .replace(/[-:]/g, "")
      .replace(/\.\d{3}/, "");
  const query = [
    ["action", "TEMPLATE"],
    ["text", event.title],
    ["dates", `${stamp(event.start)}/${stamp(event.end)}`],
    ...(event.location ? [["location", event.location]] : []),
    ...(event.details ? [["details", event.details]] : []),
  ]
    .map(([k, v]) => `${k}=${encodeURIComponent(v!)}`)
    .join("&");
  return `https://calendar.google.com/calendar/render?${query}`;
}

/**
 * The address of the signed calendar file (`calendarPath` of an appointment or a ticket, relative to the API's address),
 * in the reader's language: the file's title and note are written in it. `apiBase` is the API's public address.
 */
export function calendarFileUrl(apiBase: string, calendarPath: string, language: string): string {
  return `${apiBase.replace(/\/+$/, "")}${calendarPath}${calendarPath.includes("?") ? "&" : "?"}lang=${language === "am" ? "am" : "en"}`;
}
