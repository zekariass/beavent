/** The current time for a page that is rendered on the server per request (a helper, so a page stays free of impure calls). */
export const nowMs = (): number => Date.now();
