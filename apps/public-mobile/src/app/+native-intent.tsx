import { appRouteForWebPath } from "@/lib/links";

/**
 * Addresses that open the app from outside (a tapped text message or email, once the app is the handler of the web
 * domain): the web page of a ticket or an offer becomes its screen in the app. Everything else goes to the router as is.
 */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  try {
    return appRouteForWebPath(path) ?? path;
  } catch {
    return path;
  }
}
