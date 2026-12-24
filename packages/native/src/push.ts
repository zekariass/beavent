import type { ApiClient } from "@beavent/api-client";
import type { Translate } from "@beavent/i18n";
import Constants from "expo-constants";
import * as Device from "expo-device";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

import {
  PUSH_CHANNELS,
  registrationBody,
  safeRoute,
  type PushApp,
  type PushProblem,
} from "./push-core";

// Push notifications on this phone (plan 8.4), shared by the consumer and the business app. `expo-notifications` is
// loaded when needed and every failure leads to "unsupported" (the web build, a build made before the module was
// added, a simulator, an app without an Expo project id), so the rest of the app never depends on it.

type Notifications = typeof import("expo-notifications");

/** `unsupported`: no push here; `denied`: the phone's settings forbid it; `off`: not set up; `on`: this phone is set up. */
export type PushState = "unsupported" | "denied" | "off" | "on";

export interface PushOptions {
  app: PushApp;
  /** SecureStore key of the registered token (one per app). */
  storageKey: string;
}

/** The name of each channel as the phone's settings show it: `{ bookings: "Bookings", ... }`. */
export type ChannelNames = Record<string, string>;

/** The channel names in the person's language (Android shows them in the phone's notification settings). */
export function channelNames(app: PushApp, t: Translate): ChannelNames {
  return Object.fromEntries(
    PUSH_CHANNELS[app].map((c) => [c.id, t(`push.channel.${c.id}` as Parameters<Translate>[0])]),
  );
}

const projectId = (): string | undefined =>
  (Constants.expoConfig?.extra?.eas as { projectId?: string } | undefined)?.projectId ??
  Constants.easConfig?.projectId;

async function load(): Promise<Notifications | null> {
  if (Platform.OS === "web") return null;
  // A build made before the module was added has no native side; importing it then would raise an error.
  const modules = (globalThis as { expo?: { modules?: Record<string, unknown> } }).expo?.modules;
  if (!modules?.ExpoPushTokenManager) return null;
  try {
    return await import("expo-notifications");
  } catch {
    return null;
  }
}

/** What is in the way of push on this phone, for the developer who sees "not available"; `null` when nothing is. */
export async function pushProblem(): Promise<PushProblem | null> {
  if (Platform.OS === "web") return "web";
  if (!(await load())) return "native-module";
  if (!Device.isDevice) return "simulator";
  if (!projectId()) return "project-id";
  return null;
}

async function usable(): Promise<Notifications | null> {
  const N = await load();
  // Expo tokens come from real phones; a simulator has none.
  return N && Device.isDevice && projectId() ? N : null;
}

export function createPush({ app, storageKey }: PushOptions) {
  async function storedToken(): Promise<string | null> {
    try {
      return await SecureStore.getItemAsync(storageKey);
    } catch {
      return null;
    }
  }

  /** The Android channels exist before a notification (or the permission question on Android 13) needs them. */
  async function createChannels(N: Notifications, names: ChannelNames): Promise<void> {
    if (Platform.OS !== "android") return;
    const importance = {
      default: N.AndroidImportance.DEFAULT,
      low: N.AndroidImportance.LOW,
      high: N.AndroidImportance.HIGH,
    } as const;
    await Promise.all(
      PUSH_CHANNELS[app].map((c) =>
        N.setNotificationChannelAsync(c.id, {
          name: names[c.id] ?? c.id,
          importance: importance[c.importance],
        }),
      ),
    );
  }

  async function register(
    N: Notifications,
    api: ApiClient,
    language: string,
    names: ChannelNames,
  ): Promise<boolean> {
    await createChannels(N, names);
    const token = (await N.getExpoPushTokenAsync({ projectId: projectId()! })).data;
    const { response } = await api.POST("/v1/me/devices", {
      body: registrationBody({
        app,
        token,
        os: Platform.OS,
        appVersion: Constants.expoConfig?.version,
        language,
      }),
    });
    if (!response.ok) return false;
    await SecureStore.setItemAsync(storageKey, token);
    return true;
  }

  return {
    /** Where this phone stands: set up, off, forbidden by its settings, or unable to. */
    async state(): Promise<PushState> {
      const N = await usable();
      if (!N) return "unsupported";
      try {
        const permission = await N.getPermissionsAsync();
        if (permission.status === "granted") return (await storedToken()) ? "on" : "off";
        return permission.canAskAgain === false ? "denied" : "off";
      } catch {
        return "unsupported";
      }
    },

    /** Asks for permission if needed and sets this phone up for the signed-in person. */
    async enable(api: ApiClient, language: string, names: ChannelNames): Promise<PushState> {
      const N = await usable();
      if (!N) return "unsupported";
      try {
        await createChannels(N, names);
        let permission = await N.getPermissionsAsync();
        if (permission.status !== "granted") permission = await N.requestPermissionsAsync();
        if (permission.status !== "granted")
          return permission.canAskAgain === false ? "denied" : "off";
        return (await register(N, api, language, names)) ? "on" : "off";
      } catch {
        return "unsupported";
      }
    },

    /** Quietly keeps this phone's registration current for the signed-in person; never asks for anything. */
    async sync(api: ApiClient, language: string, names: ChannelNames): Promise<void> {
      const N = await usable();
      if (!N) return;
      try {
        await createChannels(N, names);
        if ((await N.getPermissionsAsync()).status === "granted")
          await register(N, api, language, names);
      } catch {
        // Offline or not set up: it is tried again the next time the app opens.
      }
    },

    /** Stops pushes to this phone for the signed-in person (signing out, or turning them off). */
    async disable(api: ApiClient): Promise<void> {
      const token = await storedToken();
      try {
        const N = await load();
        await N?.setBadgeCountAsync(0);
      } catch {
        // The badge is a nicety.
      }
      if (!token) return;
      try {
        await api.DELETE("/v1/me/devices/{installationId}", {
          params: { path: { installationId: token } },
        });
        await SecureStore.deleteItemAsync(storageKey);
      } catch {
        // Offline: the next push that finds the phone gone forgets it.
      }
    },

    /**
     * Shows notifications while the app is open, opens the screen a tapped notification names (`data.route`), also
     * when the tap started the app, and registers again when Expo changes this phone's token. Returns a function
     * that stops listening.
     */
    async listen(open: (route: string) => void, onTokenChange: () => void): Promise<() => void> {
      const N = await load();
      if (!N) return () => undefined;
      try {
        N.setNotificationHandler({
          handleNotification: async () => ({
            shouldPlaySound: true,
            shouldSetBadge: true,
            shouldShowBanner: true,
            shouldShowList: true,
          }),
        });
        const routeOf = (response: import("expo-notifications").NotificationResponse | null) => {
          const route = safeRoute(response?.notification.request.content.data?.route);
          if (route) open(route);
        };
        routeOf(N.getLastNotificationResponse());
        const taps = N.addNotificationResponseReceivedListener(routeOf);
        const tokens = N.addPushTokenListener(() => onTokenChange());
        return () => {
          taps.remove();
          tokens.remove();
        };
      } catch {
        return () => undefined;
      }
    },

    /** The number on the app icon (the inbox's unread count). */
    async setBadge(count: number): Promise<void> {
      const N = await load();
      try {
        await N?.setBadgeCountAsync(Math.max(0, count));
      } catch {
        // The badge is a nicety.
      }
    },
  };
}
