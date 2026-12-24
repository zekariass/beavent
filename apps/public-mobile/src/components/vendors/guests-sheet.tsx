import { BottomSheet, Button, TextField, useApp } from "@beavent/native";
import { useState } from "react";
import { View } from "react-native";

import { space } from "@beavent/ui";

/** How many guests (V-02's guests chip): one number field, applied from the footer. Mount it fresh for each opening. */
export function GuestsSheet({
  visible,
  value,
  onApply,
  onClear,
  onClose,
}: {
  visible: boolean;
  value?: number;
  onApply: (guests: number) => void;
  onClear: () => void;
  onClose: () => void;
}) {
  const { t } = useApp();
  const [text, setText] = useState(value ? String(value) : "");
  const guests = Number(text.replace(/[,\s]/g, ""));
  const valid = Number.isInteger(guests) && guests >= 1 && guests <= 100000;
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={t("eventServices.sheet.guests")}
      closeLabel={t("booking.close")}
      footer={
        <View style={{ flexDirection: "row", alignItems: "center", gap: space[3] }}>
          <Button
            flush
            variant="tertiary"
            label={t("eventServices.filter.clear")}
            onPress={onClear}
          />
          <View style={{ flex: 1 }}>
            <Button
              block
              label={t("eventServices.filter.show")}
              disabled={!valid}
              onPress={() => onApply(guests)}
            />
          </View>
        </View>
      }
    >
      <TextField
        label={t("eventServices.sheet.guests")}
        helper={t("eventServices.sheet.guestsHelper")}
        value={text}
        onChangeText={setText}
        keyboardType="number-pad"
        inputMode="numeric"
        maxLength={6}
        autoFocus
      />
    </BottomSheet>
  );
}
