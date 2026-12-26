import { Platform } from "react-native";

import { nativeEventDetails, type CalendarEvent } from "./calendar-event.ts";

/**
 * The phone's own "new event" screen (`expo-calendar`), filled in. iOS 17 and later and Android show it without any
 * calendar permission (the system screen saves the event, the app never reads a calendar); on iOS 16 the system asks
 * first. `declined` means the person said no to that question; `unavailable` means this build has no calendar module (the
 * web, Expo Go, an older development build) or the screen could not open: the caller falls back to the link and file.
 */
export type NativeCalendarResult =
  | "shown"
  | "declined"
  /** The same, and the first time since the app started: the person is told, once. */
  | "declined-first"
  | "unavailable"
  /** A system screen is already opening: nothing to do. */
  | "busy";

/** Whether this platform has a system calendar screen to try. */
export const hasNativeCalendar = Platform.OS === "ios" || Platform.OS === "android";

/** iOS 17 added add-only calendar access without a question; before it the app must be allowed first. */
const needsPermission = (): boolean =>
  Platform.OS === "ios" && Number.parseInt(String(Platform.Version), 10) < 17;

let opening = false;
let declinedTold = false;

export async function showNativeCalendar(event: CalendarEvent): Promise<NativeCalendarResult> {
  if (!hasNativeCalendar) return "unavailable";
  if (opening) return "busy";
  opening = true;
  try {
    // Loaded when tapped, so a build without the module only loses this step instead of failing the screen.
    const Calendar = await import("expo-calendar/legacy");
    if (needsPermission()) {
      const now = await Calendar.getCalendarPermissionsAsync();
      const asked = now.granted ? now : await Calendar.requestCalendarPermissionsAsync();
      if (!asked.granted) {
        const first = !declinedTold;
        declinedTold = true;
        return first ? "declined-first" : "declined";
      }
    }
    await Calendar.createEventInCalendarAsync(
      nativeEventDetails(event, Platform.OS === "ios" ? "ios" : "android"),
    );
    return "shown";
  } catch {
    return "unavailable";
  } finally {
    opening = false;
  }
}
