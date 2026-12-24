import * as WebBrowser from "expo-web-browser";

/** Address of the web platform (public site, business console). Set `EXPO_PUBLIC_WEB_URL` per build. */
const WEB_URL = process.env.EXPO_PUBLIC_WEB_URL ?? "http://localhost:3000";

/** Public address of the API (`EXPO_PUBLIC_API_URL`), for links the API itself hands out as a path (the signed calendar file). */
const API_URL = (process.env.EXPO_PUBLIC_API_URL ?? "http://localhost:8080").replace(/\/+$/, "");

/** The full address of an API path, e.g. the `calendarPath` of an appointment or a ticket. */
export const apiUrl = (path: string): string => `${API_URL}${path}`;

/** The full address of a page of the web platform, e.g. a business's public booking page to share. */
export const webUrl = (path: string): string => `${WEB_URL}${path}`;

/**
 * Opens a page of the web platform in the in-app browser, e.g. `openWeb("/business")`. Paths without a language
 * prefix are fine: the web proxy adds the visitor's remembered or browser language.
 */
export async function openWeb(path: string): Promise<void> {
  await WebBrowser.openBrowserAsync(`${WEB_URL}${path}`);
}
