import { AppProvider, ToastHost, ToastProvider, useApp, useBeaventShell } from "@beavent/native";
import { Stack, ThemeProvider, useRouter, type Href } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useRef } from "react";
import { AppState, View } from "react-native";

import { listenForPushes, setBadge, syncPush } from "../lib/push";
import { offlineCache } from "../lib/offline.ts";
import { walletStore } from "../wallet/kv.ts";

export default function RootLayout() {
  return (
    <AppProvider>
      <ToastProvider>
        <Shell />
      </ToastProvider>
    </AppProvider>
  );
}

/** Root stack: the consumer tabs, plus the sign-in modal (DD3). Ticket passes push over the tabs like every detail. */
function Shell() {
  const { t, api, language, signedIn } = useApp();
  const router = useRouter();
  const { ready, theme, scheme, colors } = useBeaventShell();
  // A tapped notification opens the screen it names (also when the tap started the app); a signed-in person's phone is
  // kept registered for pushes, again whenever Expo changes this phone's token.
  const registration = useRef<() => void>(() => undefined);
  useEffect(() => {
    registration.current = () => {
      if (signedIn) void syncPush(api, language, t);
    };
  }, [api, language, signedIn, t]);
  useEffect(() => {
    let stop: () => void = () => undefined;
    let cancelled = false;
    void listenForPushes(
      (route) => router.push(route as Href),
      () => registration.current(),
    ).then((off) => {
      if (cancelled) off();
      else stop = off;
    });
    return () => {
      cancelled = true;
      stop();
    };
  }, [router]);
  useEffect(() => {
    if (signedIn) void syncPush(api, language, t);
  }, [api, language, signedIn, t]);
  // The number on the app icon is the inbox's unread count: set when the app opens and comes back to the front,
  // and cleared when the person signs out.
  useEffect(() => {
    if (signedIn === false) {
      void setBadge(0);
      return;
    }
    if (!signedIn) return;
    const refresh = () =>
      void api
        .GET("/v1/me/inbox/unread")
        .then(({ data }) => setBadge(data?.unread ?? 0))
        .catch(() => undefined);
    refresh();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    return () => subscription.remove();
  }, [api, signedIn]);
  // Signing out (or a session that ended) empties the ticket wallet on this phone: the saved QR texts are credentials.
  useEffect(() => {
    if (signedIn === false) {
      void walletStore.clear().catch(() => undefined);
      void offlineCache.clear();
    }
  }, [signedIn]);
  if (!ready) return null;
  return (
    <ThemeProvider value={theme}>
      <StatusBar style={scheme === "dark" ? "light" : "dark"} />
      <Stack
        // A native modal screen hides what is under it, so every screen draws the toast itself (the top one wins).
        screenLayout={({ children }) => (
          <View style={{ flex: 1 }}>
            {children}
            <ToastHost />
          </View>
        )}
        screenOptions={{
          headerTintColor: colors.primary,
          headerTitleStyle: { color: colors.text },
          headerStyle: { backgroundColor: colors.background },
          headerShadowVisible: false,
          // iOS would print the previous route's name ("(tabs)") next to the arrow.
          headerBackButtonDisplayMode: "minimal",
          // ... and VoiceOver reads that name as the button's label, so it is the translated word instead.
          headerBackTitle: t("booking.back"),
          contentStyle: { backgroundColor: colors.background },
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen
          name="sign-in"
          options={{ presentation: "modal", headerShown: false, title: t("nav.signIn") }}
        />
        {/* Search covers the tabs and fades in (MARKETPLACE_NAVIGATION.md §4); results and places push over them. */}
        <Stack.Screen
          name="search"
          options={{ presentation: "fullScreenModal", animation: "fade", headerShown: false }}
        />
        {/* Booking is a full-screen flow over the venue (DD4). */}
        <Stack.Screen
          name="b/[business]/[location]/book"
          options={{ presentation: "fullScreenModal", headerShown: false }}
        />
        {/* Buying tickets is a full-screen flow over the event page (DD4); the order it makes pushes over the event. */}
        <Stack.Screen
          name="checkout/[organizer]/[event]/index"
          options={{ presentation: "fullScreenModal" }}
        />
        {/* Asking vendors for a quote is a flow over the vendor page (DD3); "booked" is its end. */}
        <Stack.Screen name="quote-request/new" options={{ presentation: "fullScreenModal" }} />
        <Stack.Screen
          name="vendor-booking/[id]/booked"
          options={{ presentation: "fullScreenModal", headerShown: false }}
        />
      </Stack>
    </ThemeProvider>
  );
}
