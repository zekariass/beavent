import { AppProvider, ToastProvider, useApp, useBeaventShell } from "@beavent/native";
import { Stack, ThemeProvider } from "expo-router";
import { StatusBar } from "expo-status-bar";

import { AccessProvider } from "@/access/provider";
import { DoorProvider } from "@/door/provider";

/** Root of Beavent Business (owners, staff and organizers); shell, theme and session come from @beavent/native. */
export default function RootLayout() {
  return (
    <AppProvider clientApp="BUSINESS_APP">
      <ToastProvider>
        <Shell />
      </ToastProvider>
    </AppProvider>
  );
}

function Shell() {
  const { ready, theme, scheme, colors } = useBeaventShell();
  const { t } = useApp();
  if (!ready) return null;
  return (
    <ThemeProvider value={theme}>
      <StatusBar style={scheme === "dark" ? "light" : "dark"} />
      <AccessProvider>
        <DoorProvider>
          <Stack
            screenOptions={{
              headerTintColor: colors.primary,
              headerTitleStyle: { color: colors.text },
              headerStyle: { backgroundColor: colors.background },
              headerShadowVisible: false,
              headerBackButtonDisplayMode: "minimal",
              headerTitleAlign: "center",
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
