import { Button, Section, Text, useApp } from "@beavent/native";
import type { MessageKey } from "@beavent/i18n";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { enablePush, pushState, type PushState } from "@/lib/push";

/**
 * Asks to turn on notifications at the moment they are useful: after a booking or a ticket purchase, never at first
 * launch. Shows nothing unless this phone can be set up and is not yet (already on, forbidden in the phone's settings,
 * or not supported here: the Notifications settings screen explains those). The phone's own permission question only
 * appears after the person taps the button.
 */
export function PushPrompt({ prompt }: { prompt: MessageKey }) {
  const { api, t, language, signedIn } = useApp();
  const [phone, setPhone] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (signedIn) void pushState().then(setPhone);
  }, [signedIn]);
  if (!signedIn || phone !== "off") return null;
  return (
    <Section title={t("notifications.title")}>
      <Text>{t(prompt)}</Text>
      <View style={{ flexDirection: "row" }}>
        <Button
          variant="secondary"
          label={t("notifications.phone.turnOn")}
          loading={busy}
          onPress={() => {
            setBusy(true);
            void enablePush(api, language, t)
              .then(setPhone)
              .finally(() => setBusy(false));
          }}
        />
      </View>
    </Section>
  );
}
