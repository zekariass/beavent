import { AppProvider, useApp, useBeaventShell } from "@beavent/native";
import { Stack, ThemeProvider } from "expo-router";
import { StatusBar } from "expo-status-bar";

import { AccessProvider } from "@/access/provider";
import { DoorProvider } from "@/door/provider";

/** Root of Beavent Business (owners, staff and organizers); shell, theme and session come from @beavent/native. */
export default function RootLayout() {
  return (
    <AppProvider clientApp="BUSINESS_APP">
      <Shell />
    </AppProvider>
  );
}

function Shell() {
  const { ready, theme, scheme, colors } = useBeaventShell();
  const { t, signedIn } = useApp();
  if (!ready) return null;
  // A new sign-in starts from nothing of the last person's rights (the provider is keyed by it).
  return (
    <ThemeProvider value={theme}>
      <StatusBar style={scheme === "dark" ? "light" : "dark"} />
      <AccessProvider key={signedIn ? "in" : "out"}>
        <DoorProvider>
          <Stack
            screenOptions={{
              headerTintColor: colors.primary,
              headerTitleStyle: { color: colors.text },
              headerStyle: { backgroundColor: colors.background },
              headerShadowVisible: false,
              contentStyle: { backgroundColor: colors.background },
            }}
          >
            <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
            <Stack.Screen
              name="walk-in"
              options={{ presentation: "modal", title: t("mobile.walkIn.title") }}
            />
            <Stack.Screen
              name="door/scan"
              options={{ presentation: "fullScreenModal", headerShown: false }}
            />
            <Stack.Screen
              name="door/lookup"
              options={{ presentation: "modal", title: t("door.lookup.title") }}
            />
          </Stack>
        </DoorProvider>
      </AccessProvider>
    </ThemeProvider>
  );
}
