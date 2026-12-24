import { channelNames, createPush, pushProblem, type PushState } from "@beavent/native";
import type { ApiClient } from "@beavent/api-client";
import type { Translate } from "@beavent/i18n";

// Push notifications of the consumer app (plan 8.4). Everything that touches `expo-notifications` is in
// `@beavent/native` (shared with the business app); this app only says which app it is.

export { pushProblem, type PushState };

const push = createPush({ app: "CONSUMER", storageKey: "beavent.push-token" });

/** Where this phone stands: set up, off, forbidden by its settings, or unable to. */
export const pushState = () => push.state();

/** Asks for permission if needed and sets this phone up for the signed-in person. */
export const enablePush = (api: ApiClient, language: string, t: Translate): Promise<PushState> =>
  push.enable(api, language, channelNames("CONSUMER", t));

/** Quietly keeps this phone's registration current for the signed-in person; never asks for anything. */
export const syncPush = (api: ApiClient, language: string, t: Translate): Promise<void> =>
  push.sync(api, language, channelNames("CONSUMER", t));

/** Stops pushes to this phone for the signed-in person (signing out, or turning them off). */
export const disablePush = (api: ApiClient) => push.disable(api);

/** Opens the screen a tapped notification names, shows notifications in the foreground, follows token changes. */
export const listenForPushes = (open: (route: string) => void, onTokenChange: () => void) =>
  push.listen(open, onTokenChange);

/** The number on the app icon: the inbox's unread count. */
export const setBadge = (count: number) => push.setBadge(count);
