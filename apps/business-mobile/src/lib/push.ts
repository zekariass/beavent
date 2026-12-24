import type { ApiClient } from "@beavent/api-client";
import type { Translate } from "@beavent/i18n";
import { channelNames, createPush, pushProblem, type PushState } from "@beavent/native";

// Push notifications of the business app (plan 8.4): new bookings and requests, vendor leads, payouts. Everything that
// touches `expo-notifications` is in `@beavent/native` (shared with the consumer app); this app registers its phones as
// the BUSINESS app, so customers' messages never arrive here and business notices never arrive in the consumer app.

export { pushProblem, type PushState };

const push = createPush({ app: "BUSINESS", storageKey: "beavent.business.push-token" });

export const pushState = () => push.state();

/** Asks for permission if needed and sets this phone up for the signed-in person. */
export const enablePush = (api: ApiClient, language: string, t: Translate): Promise<PushState> =>
  push.enable(api, language, channelNames("BUSINESS", t));

/** Quietly keeps this phone's registration current for the signed-in person; never asks for anything. */
export const syncPush = (api: ApiClient, language: string, t: Translate): Promise<void> =>
  push.sync(api, language, channelNames("BUSINESS", t));

/** Stops pushes to this phone for the signed-in person (signing out, or turning them off). */
export const disablePush = (api: ApiClient) => push.disable(api);

/** Opens the screen a tapped notification names, shows notifications in the foreground, follows token changes. */
export const listenForPushes = (open: (route: string) => void, onTokenChange: () => void) =>
  push.listen(open, onTokenChange);
