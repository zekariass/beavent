import { EmptyState, Screen, useApp } from "@beavent/native";
import { Stack, useRouter } from "expo-router";

import { ContactChange } from "../../components/account/contact-change";

/** Change the phone number that signs the person in (account security). */
export default function ChangePhoneScreen() {
  const { t, signedIn } = useApp();
  const router = useRouter();
  if (!signedIn) {
    return (
      <Screen edges={[]}>
        <Stack.Screen options={{ title: t("account.phone.title") }} />
        <EmptyState
          title={t("account.signedOut.title")}
          body={t("account.signedOut.body")}
          action={{ label: t("nav.signIn"), onPress: () => router.push("/sign-in") }}
        />
      </Screen>
    );
  }
  return <ContactChange kind="phone" />;
}
