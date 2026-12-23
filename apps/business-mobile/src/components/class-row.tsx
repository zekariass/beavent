import type { Schemas } from "@beavent/api-client";
import type { MessageKey } from "@beavent/i18n";
import { Divider, Text, useApp } from "@beavent/native";
import { space } from "@beavent/ui";
import { Pressable, View } from "react-native";

import { useRange } from "@/components/visit";
import { placesOf, stateOf, takesPlaces } from "@/logic/classes";

export type ClassDate = Schemas["CalendarClass"];

/** The class's name in the reader's language, else English, else any language it has. */
export const classTitle = (cls: ClassDate, language: string): string =>
  cls.title[language] ?? cls.title.en ?? Object.values(cls.title)[0] ?? "";

/** The one line of facts under a class's name: the word "Class", its state or its places, the room and a substitute. */
export function useClassFacts() {
  const { t } = useApp();
  return (cls: ClassDate): string => {
    const state = stateOf(cls);
    const places = takesPlaces(cls) ? placesOf(cls) : null;
    return [
      t("portal.calendar.class"),
      state ? t(`portal.events.status.${state}` as MessageKey) : null,
      places ? t("mobile.calendar.classPlaces", places) : null,
      cls.roomName,
      cls.substitute ? t("portal.calendar.classSubstitute") : null,
    ]
      .filter(Boolean)
      .join(" · ");
  };
}

/**
 * One class date in a plain list (DD9: rows with dividers), shaped like a visit row: the time in the calendar's zone (and
 * Ethiopian time for Amharic readers), the class's name, its instructor, and a line that starts with the word "Class"
 * (so a class is never told apart by colour alone), then its state or its places. The divider is above the row.
 */
export function ClassRow({
  cls,
  zone,
  onPress,
  first,
}: {
  cls: ClassDate;
  zone: string;
  onPress: () => void;
  first?: boolean;
}) {
  const { t, language, colors } = useApp();
  const range = useRange(zone);
  const facts = useClassFacts();
  const time = range(cls.start);
  const title = classTitle(cls, language);
  return (
    <View>
      {first ? null : <Divider inset={0} />}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${t("portal.calendar.classOpen", { title })}, ${time.primary}`}
        onPress={onPress}
        style={({ pressed }) => ({
          flexDirection: "row",
          gap: space[4],
          minHeight: 56,
          paddingVertical: space[3],
          backgroundColor: pressed ? colors.surfacePressed : "transparent",
        })}
      >
        <View style={{ width: 88, gap: space[0.5] }}>
          <Text role="labelStrong" numeric>
            {time.primary}
          </Text>
          {time.secondary ? (
            <Text role="caption" tone="muted" numeric>
              {time.secondary}
            </Text>
          ) : null}
        </View>
        <View style={{ flex: 1, gap: space[1] }}>
          <Text role="bodyStrong">{title}</Text>
          {cls.instructorName ? (
            <Text role="caption" tone="muted">
              {t("mobile.calendar.classWith", { name: cls.instructorName })}
            </Text>
          ) : null}
          <Text role="caption" tone="muted">
            {facts(cls)}
          </Text>
        </View>
      </Pressable>
    </View>
  );
}
