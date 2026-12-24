// The parts of push notifications that need no phone: which Android channels each app has, what an app registers with
// the API, and which tapped-notification routes are safe to open. `push.ts` wraps them around expo-notifications.

/** Which Beavent app a phone's push token belongs to (the API sends a business's notices only to the business app). */
export type PushApp = "CONSUMER" | "BUSINESS";

export type ChannelImportance = "default" | "low" | "high";

export interface PushChannel {
  /** The channel id the API puts on each push (`channelId`); must match the backend's `PushPolicy`. */
  id: string;
  importance: ChannelImportance;
}

/**
 * The Android notification channels of each app: what the person can switch on and off per kind of message in the
 * phone's settings. `default` carries anything without a channel.
 */
export const PUSH_CHANNELS: Record<PushApp, readonly PushChannel[]> = {
  CONSUMER: [
    { id: "default", importance: "default" },
    { id: "bookings", importance: "high" },
    { id: "tickets", importance: "high" },
    { id: "account", importance: "high" },
    { id: "marketing", importance: "low" },
  ],
  BUSINESS: [
    { id: "default", importance: "default" },
    { id: "bookings", importance: "high" },
    { id: "door", importance: "high" },
    { id: "payouts", importance: "default" },
    { id: "account", importance: "default" },
  ],
};

/** Why push cannot work here, for a developer; `null` when nothing is in the way. */
export type PushProblem = "web" | "native-module" | "simulator" | "project-id";

export interface DeviceRegistration {
  installationId: string;
  platform: "IOS" | "ANDROID";
  pushToken: string;
  appVersion?: string;
  locale: string;
  app: PushApp;
}

/**
 * What `POST /v1/me/devices` gets. The Expo token is unique to this installation and not guessable, so it also names
 * the installation.
 */
export function registrationBody(input: {
  app: PushApp;
  token: string;
  os: string;
  appVersion?: string;
  language: string;
}): DeviceRegistration {
  return {
    installationId: input.token,
    platform: input.os === "ios" ? "IOS" : "ANDROID",
    pushToken: input.token,
    appVersion: input.appVersion,
    locale: input.language,
    app: input.app,
  };
}

/**
 * The in-app route a tapped notification names (`data.route`), or `null`. Only paths inside the app are followed: a
 * notification can never send the person to another address or to a scheme.
 */
export function safeRoute(value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("://") ||
    value.includes("\\")
  ) {
    return null;
  }
  return value;
}
