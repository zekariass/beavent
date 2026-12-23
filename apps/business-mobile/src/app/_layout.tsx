import { AppProvider, ToastProvider, useApp, useBeaventShell } from "@beavent/native";
import { Stack, ThemeProvider, usePathname, useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";

import { AccessProvider, useIsDoorDevice } from "@/access/provider";
import { DoorProvider } from "@/door/provider";
import { doorDeviceMayOpen } from "@/logic/access";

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

/**
 * A phone paired as a door device with nobody signed in only opens the door screens: a link or a stale route to anything
 * else (Today, sales, visits, refunds) lands on Check-in instead.
 */
function DoorDeviceGate() {
  const device = useIsDoorDevice();
  const pathname = usePathname();
  const router = useRouter();
  useEffect(() => {
    if (device && !doorDeviceMayOpen(pathname)) router.replace("/checkin");
  }, [device, pathname, router]);
  return null;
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
          <DoorDeviceGate />
          <Stack
            screenOptions={{
              headerTintColor: colors.primary,
              headerTitleStyle: { color: colors.text },
              headerStyle: { backgroundColor: colors.background },
              headerShadowVisible: false,
              headerBackButtonDisplayMode: "minimal",
              headerBackTitle: t("booking.back"),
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
