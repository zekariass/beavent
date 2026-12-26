/**
 * One calendar entry (an appointment or an event date) as the app knows it, and its mapping to what the phone's own
 * "new event" screen takes. Pure (no React Native), so the mapping runs in unit tests. The times are UTC instants from the
 * API; `timeZone` is the IANA zone of the venue and only tells the calendar app where the event happens.
 */
export interface CalendarEvent {
  title: string;
  /** ISO instants. */
  start: string;
  end: string;
  /** Landmark-first place line. */
  location?: string;
  /** What the notes say besides the link: the booking or ticket reference. */
  details?: string;
  /** The web page of the booking or event, to come back to from the calendar. */
  url?: string;
  /** IANA zone of the venue. */
  timeZone?: string;
}

export type NativePlatform = "ios" | "android";

/** What `createEventInCalendarAsync` of `expo-calendar` takes. */
export interface NativeEventDetails {
  title: string;
  startDate: string;
  endDate: string;
  location?: string;
  notes?: string;
  /** iOS only: Android's event screen has no address field, so there the link is in the notes. */
  url?: string;
  timeZone?: string;
}

const HOUR = 3_600_000;

/** The notes of a calendar entry: the details, then the link back. */
export function eventNotes(event: Pick<CalendarEvent, "details" | "url">): string {
  return [event.details, event.url].filter(Boolean).join("\n");
}

const validZone = (zone: string | undefined): string | undefined => {
  if (!zone) return undefined;
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return zone;
  } catch {
    return undefined;
  }
};

/**
 * The details for the phone's add-event screen. An end that is not after the start becomes one hour after it (the system
 * screens misbehave with a negative length). Empty fields are left out, so the screen shows them empty.
 */
export function nativeEventDetails(
  event: CalendarEvent,
  platform: NativePlatform,
): NativeEventDetails {
  const start = new Date(event.start);
  let end = new Date(event.end);
  if (!(end.getTime() > start.getTime())) end = new Date(start.getTime() + HOUR);
  const notes = platform === "ios" ? event.details : eventNotes(event);
  const zone = validZone(event.timeZone);
  return {
    title: event.title,
    startDate: start.toISOString(),
    endDate: end.toISOString(),
    ...(event.location ? { location: event.location } : {}),
    ...(notes ? { notes } : {}),
    ...(platform === "ios" && event.url ? { url: event.url } : {}),
    ...(zone ? { timeZone: zone } : {}),
  };
}
