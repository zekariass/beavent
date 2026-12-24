import {
  ETHIOPIAN_MONTHS,
  WEEKDAYS,
  defaultDisplayPreferences,
  gregorianToEthiopian,
} from "@beavent/calendar";
import { BottomSheet, Button, IconButton, Text, selectionFeedback, useApp } from "@beavent/native";
import { borderWidth, radius, size, space } from "@beavent/ui";
import { addDays, calendarLanguage, todayIn } from "@beavent/venue";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { MARKET } from "@/lib/places";
import { addMonths, dualDayLine, monthGrid, parseDay } from "@/vendors/model";

/** How far ahead an event can be asked for when the screen gives no limit: about two years. */
export const MAX_DAYS_AHEAD = 730;

/**
 * A day of the event (V-04's date field and V-02's date chip): a month at a time, Monday first, each day in the
 * reader's calendar with the other one small beneath it (DD7). Days before `min` and after `max` are off. Mount it fresh for each
 * opening (`key`), so it starts on the chosen month.
 */
export function DatePickerSheet({
  visible,
  title,
  value,
  min,
  max,
  onPick,
  onClear,
  onClose,
}: {
  visible: boolean;
  title: string;
  value?: string;
  /** The first day that can be chosen (`YYYY-MM-DD`); defaults to today in the market's zone. */
  min?: string;
  /** The last day that can be chosen (`YYYY-MM-DD`); defaults to two years from today. A booking passes its `bookableUntil`. */
  max?: string;
  onPick: (day: string) => void;
  onClear?: () => void;
  onClose: () => void;
}) {
  const { t, language, colors } = useApp();
  const today = todayIn(MARKET.timeZone);
  const first = min ?? today;
  const last = max ?? addDays(today, MAX_DAYS_AHEAD);
  const start = parseDay(value ?? first);
  const [view, setView] = useState({ year: start.year, month: start.month });
  const lang = calendarLanguage(language);
  const ethiopianFirst = defaultDisplayPreferences(lang).calendar === "ETHIOPIAN";
  const weeks = monthGrid(view.year, view.month);
  const head = new Intl.DateTimeFormat(lang === "om" ? "en" : lang, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(Date.UTC(view.year, view.month - 1, 1));
  // The Ethiopian months this Gregorian month touches, "ታኅሣሥ – ጥር 2019".
  const lastDay = new Date(Date.UTC(view.year, view.month, 0)).getUTCDate();
  const e1 = gregorianToEthiopian({ year: view.year, month: view.month, day: 1 });
  const e2 = gregorianToEthiopian({ year: view.year, month: view.month, day: lastDay });
  const names = ETHIOPIAN_MONTHS[lang];
  const ethiopian = `${names[e1.month - 1]}${e1.month === e2.month ? "" : ` – ${names[e2.month - 1]}`} ${e2.year}`;
  const before = addMonths(view.year, view.month, -1);
  const canGoBack =
    before.year * 12 + before.month >= Number(first.slice(0, 4)) * 12 + Number(first.slice(5, 7));
  const after = addMonths(view.year, view.month, 1);
  const canGoForward =
    after.year * 12 + after.month <= Number(last.slice(0, 4)) * 12 + Number(last.slice(5, 7));

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={title}
      closeLabel={t("booking.close")}
      footer={
        onClear && value ? (
          <Button
            block
            variant="secondary"
            label={t("eventServices.filter.clear")}
            onPress={onClear}
          />
        ) : undefined
      }
    >
      <View style={{ gap: space[3] }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: space[3] }}>
          <View style={{ flex: 1 }}>
            <Text role="title2" accessibilityRole="header">
              {ethiopianFirst ? ethiopian : head}
            </Text>
            <Text role="caption" tone="muted">
              {ethiopianFirst ? head : ethiopian}
            </Text>
          </View>
          <View
            style={{ opacity: canGoBack ? 1 : 0.4 }}
            pointerEvents={canGoBack ? "auto" : "none"}
          >
            <IconButton
              icon="chevronBack"
              label={t("eventServices.date.prev")}
              onPress={() => setView((v) => addMonths(v.year, v.month, -1))}
            />
          </View>
          <View
            style={{ opacity: canGoForward ? 1 : 0.4 }}
            pointerEvents={canGoForward ? "auto" : "none"}
          >
            <IconButton
              icon="chevron"
              label={t("eventServices.date.next")}
              onPress={() => setView((v) => addMonths(v.year, v.month, 1))}
            />
          </View>
        </View>
        <View style={{ flexDirection: "row" }}>
          {WEEKDAYS[lang].map((name) => (
            <View key={name} style={{ flex: 1, alignItems: "center" }}>
              <Text role="caption" tone="muted" aria-hidden>
                {[...name][0]}
              </Text>
            </View>
          ))}
        </View>
        {weeks.map((week, w) => (
          <View key={w} style={{ flexDirection: "row" }}>
            {week.map((day, d) => {
              if (!day) return <View key={d} style={{ flex: 1 }} />;
              const { year, month, day: n } = parseDay(day);
              const eth = gregorianToEthiopian({ year, month, day: n });
              const off = day < first || day > last;
              const selected = day === value;
              const isToday = day === today;
              const big = ethiopianFirst ? eth.day : n;
              const small = ethiopianFirst ? n : eth.day;
              return (
                <View key={d} style={{ flex: 1, alignItems: "center" }}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={dualDayLine(day, language)}
                    accessibilityState={{ selected, disabled: off }}
                    disabled={off}
                    onPress={() => {
                      selectionFeedback();
                      onPick(day);
                    }}
                    style={({ pressed }) => ({
                      width: "100%",
                      maxWidth: size.touchTarget + space[1],
                      minHeight: size.touchTarget + space[1],
                      alignItems: "center",
                      justifyContent: "center",
                      borderRadius: radius.md,
                      borderWidth: isToday && !selected ? borderWidth.selected : 0,
                      borderColor: colors.text,
                      backgroundColor: selected
                        ? colors.primary
                        : pressed
                          ? colors.surfacePressed
                          : "transparent",
                    })}
                  >
                    <Text
                      role="bodyStrong"
                      tone={selected ? "onPrimary" : off ? "subtle" : "default"}
                      numeric
                    >
                      {big}
                    </Text>
                    <Text role="caption" tone={selected ? "onPrimary" : "subtle"} numeric>
                      {small}
                    </Text>
                  </Pressable>
                </View>
              );
            })}
          </View>
        ))}
      </View>
    </BottomSheet>
  );
}
