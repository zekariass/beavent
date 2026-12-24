import { AppProvider, ToastProvider, useApp, useBeaventShell } from "@beavent/native";
import { Stack, ThemeProvider, useRouter, type Href } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";

import { listenForPushes, syncPush } from "../lib/push";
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
  // A tapped notification opens the screen it names; a signed-in person's phone is kept registered for pushes.
  useEffect(() => {
    let stop: () => void = () => undefined;
    let cancelled = false;
    void listenForPushes((route) => router.push(route as Href)).then((off) => {
      if (cancelled) off();
      else stop = off;
    });
    return () => {
      cancelled = true;
      stop();
    };
  }, [router]);
  useEffect(() => {
    if (signedIn) void syncPush(api, language);
  }, [api, language, signedIn]);
  // Signing out (or a session that ended) empties the ticket wallet on this phone: the saved QR texts are credentials.
  useEffect(() => {
    if (signedIn === false) void walletStore.clear().catch(() => undefined);
  }, [signedIn]);
  if (!ready) return null;
  return (
    <ThemeProvider value={theme}>
      <StatusBar style={scheme === "dark" ? "light" : "dark"} />
      <Stack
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
