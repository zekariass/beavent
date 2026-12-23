import { SignInPanel, Text } from "@beavent/native";
import { space } from "@beavent/ui";
import { View } from "react-native";

/**
 * A tab that needs an account (Saved, Bookings) says why and asks for the sign-in right there (Figma S-05, DD10): the
 * shared phone-or-email code panel, no detour to another screen.
 */
export function InlineSignIn({ title, body }: { title: string; body: string }) {
  return (
    <View style={{ gap: space[3] }}>
      <View style={{ gap: space[1] }}>
        <Text role="title1" accessibilityRole="header">
          {title}
        </Text>
        <Text role="body" tone="muted">
          {body}
        </Text>
      </View>
      <SignInPanel askName />
    </View>
  );
}
