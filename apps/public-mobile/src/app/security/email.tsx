import { EmptyState, Screen, useApp } from "@beavent/native";
import { Stack, useRouter } from "expo-router";

import { ContactChange } from "../../components/account/contact-change";

/** Add or change the email address that signs the person in (account security). */
export default function ChangeEmailScreen() {
  const { t, signedIn } = useApp();
  const router = useRouter();
  if (!signedIn) {
    return (
      <Screen edges={[]}>
        <Stack.Screen options={{ title: t("account.email.titleAdd") }} />
        <EmptyState
          title={t("account.signedOut.title")}
          body={t("account.signedOut.body")}
          action={{ label: t("nav.signIn"), onPress: () => router.push("/sign-in") }}
        />
      </Screen>
    );
  }
  return <ContactChange kind="email" />;
}
