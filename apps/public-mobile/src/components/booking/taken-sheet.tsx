import type { Schemas } from "@beavent/api-client";
import { defaultDisplayPreferences, formatDualDate, formatDualTime } from "@beavent/calendar";
import { BottomSheet, Button, TimeSlot, Text, useApp } from "@beavent/native";
import { space } from "@beavent/ui";
import { calendarLanguage, localDateOf } from "@beavent/venue";
import { View } from "react-native";

/** The free times closest to one somebody else just took (ST8), earliest first. */
export function closestSlots(
  slots: Schemas["AvailabilitySlot"][],
  taken: string,
  count = 3,
): Schemas["AvailabilitySlot"][] {
  return slots
    .filter((s) => s.start !== taken)
    .sort(
      (a, b) =>
        Math.abs(Date.parse(a.start) - Date.parse(taken)) -
        Math.abs(Date.parse(b.start) - Date.parse(taken)),
    )
    .slice(0, count)
    .sort((a, b) => a.start.localeCompare(b.start));
}

/**
 * "That time was just taken" (Figma ST8): says which time went, offers the closest free ones as chips and "Pick a new
 * time". Shared by booking and rescheduling; `slots` are the freshly loaded free times.
 */
export function TakenSheet({
  taken,
  slots,
  timeZone,
  onPick,
  onClose,
}: {
  /** The instant that was taken; null keeps the sheet closed. */
  taken: string | null;
  /** Fresh free times; the sheet waits for them (null while they load). */
  slots: Schemas["AvailabilitySlot"][] | null;
  timeZone: string;
  /** A closest time was chosen. */
  onPick: (start: string) => void;
  onClose: () => void;
}) {
  const { t, language } = useApp();
  const prefs = defaultDisplayPreferences(calendarLanguage(language), timeZone);
  const alternatives = taken && slots ? closestSlots(slots, taken) : [];
  return (
    <BottomSheet
      visible={taken != null && slots != null}
      onClose={onClose}
      title={t("booking.taken.title")}
      closeLabel={t("booking.close")}
      footer={<Button block label={t("booking.taken.pick")} onPress={onClose} />}
    >
      {taken ? (
        <View style={{ gap: space[3] }}>
          <Text role="body" tone="muted">
            {t("booking.taken.body", { time: formatDualTime(taken, prefs).primary })}
          </Text>
          {alternatives.length === 0 ? (
            <Text role="body">{t("booking.taken.none")}</Text>
          ) : (
            <View style={{ gap: space[2] }}>
              <Text role="label" tone="muted">
                {t("booking.taken.closest")}
              </Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[2] }}>
                {alternatives.map((s) => (
                  <TimeSlot
                    key={s.start}
                    value={
                      localDateOf(s.start, timeZone) === localDateOf(taken, timeZone)
                        ? formatDualTime(s.start, prefs, { short: true })
                        : {
                            // Another day: both calendars' dates and both clocks' times (DD7).
                            primary: `${formatDualDate(s.start, prefs, { weekday: true, year: false }).primary}, ${formatDualTime(s.start, prefs, { short: true }).primary}`,
                            secondary: `${formatDualDate(s.start, prefs, { year: false }).secondary}, ${formatDualTime(s.start, prefs, { short: true }).secondary}`,
                          }
                    }
                    onPress={() => onPick(s.start)}
                  />
                ))}
              </View>
            </View>
          )}
        </View>
      ) : null}
    </BottomSheet>
  );
}
