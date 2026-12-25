import { BottomSheet, OptionRow, Text, useApp } from "@beavent/native";
import { View } from "react-native";

/** One event to choose from: its title and, when it has a date, the line to show under it (both calendars). */
export interface EventChoice {
  id: string;
  title: string;
  when?: string;
}

/**
 * Which event the reviews are of: "All events" first, then the business's events (upcoming first, then past), one radio
 * row each. Choosing a row closes the sheet; `value` is the chosen event, `undefined` for all of them.
 */
export function EventPickerSheet({
  visible,
  choices,
  value,
  onChoose,
  onClose,
}: {
  visible: boolean;
  choices: EventChoice[];
  value: string | undefined;
  onChoose: (eventId: string | undefined) => void;
  onClose: () => void;
}) {
  const { t } = useApp();
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={t("evrev.filter.event")}
      closeLabel={t("booking.close")}
    >
      <View accessibilityRole="radiogroup">
        <OptionRow
          title={t("evrev.filter.allEvents")}
          selected={value === undefined}
          onPress={() => onChoose(undefined)}
        />
        {choices.map((c) => (
          <OptionRow
            key={c.id}
            title={c.title}
            subtitle={c.when}
            selected={value === c.id}
            onPress={() => onChoose(c.id)}
          />
        ))}
      </View>
      {choices.length === 0 ? <Text tone="muted">{t("business-gaps-3.picker.none")}</Text> : null}
    </BottomSheet>
  );
}
