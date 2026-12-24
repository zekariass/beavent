import { Banner, Button, Text, TextField, useApp } from "@beavent/native";
import { space } from "@beavent/ui";
import { useState } from "react";
import { View } from "react-native";

import type { CodeNote } from "@/hooks/use-ticket-options";

/**
 * "Have a promo or access code?" (design E-07): one field. An access code unlocks the hidden ticket types the organizer
 * made for it, and they join the list; it is the event page's `unlock` from `useTicketOptions` that tries it. Opens only
 * when the person asks, so the common path has no extra field.
 */
export function CodeField({ unlock }: { unlock: (code: string) => Promise<CodeNote> }) {
  const { t } = useApp();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<CodeNote | null>(null);

  async function apply() {
    if (!text.trim()) return;
    setBusy(true);
    setNote(await unlock(text));
    setBusy(false);
  }

  if (!open)
    return (
      <View style={{ alignItems: "flex-start" }}>
        <Button
          flush
          variant="tertiary"
          label={t("events.checkout.code.open")}
          onPress={() => setOpen(true)}
        />
      </View>
    );
  return (
    <View style={{ gap: space[3] }}>
      <TextField
        label={t("events.checkout.code.label")}
        value={text}
        onChangeText={setText}
        autoCapitalize="characters"
        autoCorrect={false}
        returnKeyType="done"
        onSubmitEditing={() => void apply()}
      />
      <Button
        variant="secondary"
        label={t("events.checkout.code.apply")}
        loading={busy}
        disabled={!text.trim()}
        onPress={() => void apply()}
      />
      {note ? (
        note === "ACCESS" ? (
          <Banner tone="success">{t("events.checkout.code.ACCESS")}</Banner>
        ) : (
          <Text role="caption" tone="danger" accessibilityLiveRegion="polite">
            {note === "NOT_VALID"
              ? t("events.checkout.promo.UNKNOWN")
              : t(note === "RATE" ? "events.checkout.code.RATE" : "events.checkout.code.ERROR")}
          </Text>
        )
      ) : null}
    </View>
  );
}
