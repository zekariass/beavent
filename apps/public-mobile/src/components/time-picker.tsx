import type { Schemas } from "@beavent/api-client";
import {
  ETHIOPIAN_MONTHS,
  WEEKDAYS,
  formatDualTime,
  formatMonthDay,
  gregorianToEthiopian,
  gregorianToJdn,
  isoWeekday,
} from "@beavent/calendar";
import { DatePill, Text, TimeSlot, useApp } from "@beavent/native";
import { layout, space } from "@beavent/ui";
import { addDays, calendarLanguage, partOfDay, todayIn } from "@beavent/venue";
import { ScrollView, View, useWindowDimensions } from "react-native";

import { monthTitle } from "@/lib/month";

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
  const { language, display } = useApp();
  const lang = calendarLanguage(language);
  // The calendar the person chose (not only the language's default), the other one small beside it.
  const ethiopianFirst = display.calendar === "ETHIOPIAN";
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
        const gregorianMonth = formatMonthDay(
          { year: y, month: m, day: d },
          "GREGORIAN",
          lang,
        ).month;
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

/** The slots of a day in an even grid that fills the width: three columns (two at large font sizes), as in Figma M-BK-02. */
function SlotRows({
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
  const { display } = useApp();
  const { fontScale } = useWindowDimensions();
  const columns = fontScale > 1.3 ? 2 : 3;
  const prefs = { ...display, timeZone };
  const rows: Schemas["AvailabilitySlot"][][] = [];
  for (let i = 0; i < slots.length; i += columns) rows.push(slots.slice(i, i + columns));
  return (
    <View style={{ gap: space[2] }}>
      {rows.map((row) => (
        <View key={row[0]!.start} style={{ flexDirection: "row", gap: space[2] }}>
          {Array.from({ length: columns }, (_, column) => {
            const s = row[column];
            return (
              <View key={column} style={{ flex: 1 }}>
                {s ? (
                  <TimeSlot
                    fill
                    value={formatDualTime(s.start, prefs, { short: true })}
                    selected={chosen === s.start}
                    onPress={() => onChoose(s.start)}
                  />
                ) : null}
              </View>
            );
          })}
        </View>
      ))}
    </View>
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
  const { t } = useApp();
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
            <SlotRows slots={inPeriod} timeZone={timeZone} chosen={chosen} onChoose={onChoose} />
          </View>
        );
      })}
    </View>
  );
}

/**
 * The month shown beside the day strip ("December 2026", the other calendar's month under it), as in Figma M-BK-02. It
 * names the month of the selected day.
 */
export function MonthHeading({ date }: { date: string }) {
  const { language, display } = useApp();
  const lang = calendarLanguage(language);
  const title = monthTitle(date, lang, display.calendar === "ETHIOPIAN");
  return (
    <View style={{ flex: 1, gap: space[1] }} accessible accessibilityRole="header">
      <Text role="title1">{title.primary}</Text>
      <Text role="label" tone="muted">
        {title.secondary}
      </Text>
    </View>
  );
}
