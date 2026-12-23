import { IconButton, Screen, SignInPanel, useApp } from "@beavent/native";
import { space } from "@beavent/ui";
import { useRouter } from "expo-router";
import { useEffect } from "react";
import { View } from "react-native";

/**
 * Sign-in (C-6; Figma M-SI-01..04) as a modal: the close button, then the shared phone-or-email code panel with its
 * step headings. Closes itself once the person is signed in, returning to what they were doing.
 */
export default function SignInScreen() {
  const { t, signedIn } = useApp();
  const router = useRouter();
  useEffect(() => {
    if (signedIn && router.canGoBack()) router.back();
  }, [signedIn, router]);
  return (
    <Screen edges={["top"]}>
      <View style={{ alignItems: "flex-start", marginStart: -space[2] }}>
        <IconButton
          icon="close"
          variant="plain"
          label={t("booking.close")}
          onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))}
        />
      </View>
      <SignInPanel askName headings intro={t("mobile.signIn.hint")} />
    </Screen>
  );
}
