import type { Schemas } from "@beavent/api-client";
import {
  ETHIOPIAN_MONTHS,
  WEEKDAYS,
  defaultDisplayPreferences,
  formatDualTime,
  gregorianToEthiopian,
  gregorianToJdn,
  isoWeekday,
} from "@beavent/calendar";
import { DatePill, Text, TimeSlot, useApp } from "@beavent/native";
import { layout, space } from "@beavent/ui";
import { addDays, calendarLanguage, partOfDay, todayIn } from "@beavent/venue";
import { ScrollView, View } from "react-native";

/**
 * The time step shared by booking (S-08) and rescheduling (S-12) in the app: a strip of seven days with the reader's
 * calendar first, then times grouped into morning, afternoon and evening, each in both conventions (DD7). Same
 * rules as the web picker (`apps/web/src/components/booking/time.tsx`).
 */
export function DayStrip({
  from,
  selected,
  withTimes,
  onSelect,
  count = 7,
  timeZone = "Africa/Addis_Ababa",
}: {
  from: string;
  /** One day, or several (the waitlist chooses up to seven). */
  selected: string | ReadonlySet<string>;
  withTimes: Set<string> | null;
  onSelect: (date: string) => void;
  count?: number;
  /** The place's zone, for which day is today. */
  timeZone?: string;
}) {
  const { language } = useApp();
  const lang = calendarLanguage(language);
  const ethiopianFirst = defaultDisplayPreferences(lang).calendar === "ETHIOPIAN";
  const today = todayIn(timeZone);
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ marginHorizontal: -layout.gutter }}
      contentContainerStyle={{ gap: space[2], paddingHorizontal: layout.gutter }}
    >
      {Array.from({ length: count }, (_, i) => addDays(from, i)).map((date) => {
        const [y, m, d] = date.split("-").map(Number) as [number, number, number];
        const weekday =
          WEEKDAYS[lang][isoWeekday(gregorianToJdn({ year: y, month: m, day: d })) - 1]!;
        const eth = gregorianToEthiopian({ year: y, month: m, day: d });
        const gregorianMonth = new Intl.DateTimeFormat("en", {
          month: "short",
          timeZone: "UTC",
        }).format(Date.UTC(y, m - 1, d));
        const ethiopianMonth = ETHIOPIAN_MONTHS[lang][eth.month - 1]!;
        const isSelected = typeof selected === "string" ? date === selected : selected.has(date);
        const empty = withTimes != null && !withTimes.has(date);
        const big = ethiopianFirst ? eth.day : d;
        const small = ethiopianFirst ? `${gregorianMonth} ${d}` : `${ethiopianMonth} ${eth.day}`;
        const short = lang === "en" ? weekday.slice(0, 3) : weekday;
        return (
          <DatePill
            key={date}
            weekday={short}
            day={String(big)}
            other={small}
            selected={isSelected}
            empty={empty}
            today={date === today}
            label={`${weekday}, ${gregorianMonth} ${d}, ${ethiopianMonth} ${eth.day}`}
            onPress={() => onSelect(date)}
          />
        );
      })}
    </ScrollView>
  );
}

export function TimeGrid({
  slots,
  timeZone,
  chosen,
  onChoose,
}: {
  slots: Schemas["AvailabilitySlot"][];
  timeZone: string;
  chosen: string | null;
  onChoose: (start: string) => void;
}) {
  const { language, t } = useApp();
  const prefs = defaultDisplayPreferences(calendarLanguage(language), timeZone);
  return (
    <View style={{ gap: space[5] }}>
      {(["morning", "afternoon", "evening"] as const).map((period) => {
        const inPeriod = slots.filter((s) => partOfDay(s.start, timeZone) === period);
        if (inPeriod.length === 0) return null;
        return (
          <View key={period} style={{ gap: space[3] }}>
            <Text role="title2" accessibilityRole="header">
              {t(`booking.time.${period}`)}
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[2] }}>
              {inPeriod.map((s) => (
                <TimeSlot
                  key={s.start}
                  value={formatDualTime(s.start, prefs)}
                  selected={chosen === s.start}
                  onPress={() => onChoose(s.start)}
                />
              ))}
            </View>
          </View>
        );
      })}
    </View>
  );
}
