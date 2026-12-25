import type { Schemas } from "@beavent/api-client";
import {
  ETHIOPIAN_MONTHS,
  WEEKDAYS,
  formatDualDate,
  formatMonthDay,
  gregorianToEthiopian,
  gregorianToJdn,
  isoWeekday,
} from "@beavent/calendar";
import { problemMessage } from "@beavent/i18n";
import {
  Banner,
  Bleed,
  BottomSheet,
  Button,
  DatePill,
  Skeleton,
  StickyActionBar,
  Text,
  TimeSlot,
  useApp,
} from "@beavent/native";
import { layout, space } from "@beavent/ui";
import { addDays, calendarLanguage, pick, todayIn, waitlistWhen } from "@beavent/venue";
import { useEffect, useState } from "react";
import { ScrollView, View, useWindowDimensions } from "react-native";

import { staffDualTime } from "@/lib/clock";
import { whenOf } from "@/lib/when";
import {
  dayToShow,
  daysWithTimes,
  earlierWeek,
  timesByPart,
  type FreeTime,
} from "@/logic/waitlist-offer";

type Entry = Schemas["WaitlistEntry"];
type Loaded = { kind: "ready"; times: FreeTime[] } | { kind: "error"; offline: boolean };

/** Seven date pills from `from`, the person's calendar first (as the consumer app's day strip). */
function Days({
  from,
  selected,
  withTimes,
  zone,
  onSelect,
}: {
  from: string;
  selected: string;
  withTimes: Set<string> | null;
  zone: string;
  onSelect: (date: string) => void;
}) {
  const { language, display } = useApp();
  const lang = calendarLanguage(language);
  const ethiopianFirst = display.calendar === "ETHIOPIAN";
  const today = todayIn(zone);
  return (
    <Bleed>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: space[2], paddingHorizontal: layout.gutter }}
      >
        {Array.from({ length: 7 }, (_, i) => addDays(from, i)).map((date) => {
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
          return (
            <DatePill
              key={date}
              weekday={lang === "en" ? weekday.slice(0, 3) : weekday}
              day={String(ethiopianFirst ? eth.day : d)}
              other={ethiopianFirst ? `${gregorianMonth} ${d}` : `${ethiopianMonth} ${eth.day}`}
              selected={date === selected}
              empty={withTimes != null && !withTimes.has(date)}
              today={date === today}
              label={`${weekday}, ${gregorianMonth} ${d}, ${ethiopianMonth} ${eth.day}`}
              onPress={() => onSelect(date)}
            />
          );
        })}
      </ScrollView>
    </Bleed>
  );
}

/**
 * The front desk offers a waiting person a time by hand (S-15, the business's side): the free times of seven days for
 * the entry's service, in both time conventions (24-hour for the team), and the one main button in the sticky bar. The
 * offer is the waitlist's own: held for them, sent by text message, answered from their phone.
 */
export function WaitlistOfferSheet({
  orgId,
  entry,
  onClose,
  onOffered,
}: {
  orgId: string;
  entry: Entry | null;
  onClose: () => void;
  onOffered: (entry: Entry) => void;
}) {
  const { api, t, language, display } = useApp();
  const { fontScale } = useWindowDimensions();
  const zone = entry?.timezone ?? "Africa/Addis_Ababa";
  const today = todayIn(zone);
  const [from, setFrom] = useState(today);
  const [attempt, setAttempt] = useState(0);
  const key = entry ? `${entry.id}:${from}:${attempt}` : null;
  const [loaded, setLoaded] = useState<{ key: string; result: Loaded } | null>(null);
  const result = loaded && loaded.key === key ? loaded.result : null;
  const [day, setDay] = useState<string | null>(null);
  const [chosen, setChosen] = useState<FreeTime | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!entry || !key) return;
    let cancelled = false;
    api
      .GET("/v1/orgs/{orgId}/waitlist/{entryId}/times", {
        params: { path: { orgId, entryId: entry.id }, query: { from } },
      })
      .then(({ data }) => {
        if (cancelled) return;
        setLoaded({
          key,
          result: data ? { kind: "ready", times: data.items } : { kind: "error", offline: false },
        });
      })
      .catch(() => !cancelled && setLoaded({ key, result: { kind: "error", offline: true } }));
    return () => {
      cancelled = true;
    };
  }, [api, orgId, entry, from, key]);

  const reset = () => {
    setFrom(today);
    setDay(null);
    setChosen(null);
    setError(null);
  };
  const close = () => {
    reset();
    onClose();
  };
  const week = (next: string) => {
    setFrom(next);
    setDay(null);
    setChosen(null);
  };

  async function offer() {
    if (!entry || !chosen) return;
    setBusy(true);
    setError(null);
    try {
      const { data, error: problem } = await api.POST("/v1/orgs/{orgId}/waitlist/{entryId}/offer", {
        params: { path: { orgId, entryId: entry.id } },
        body: { start: chosen.start, staffId: chosen.staffId },
      });
      if (data) {
        reset();
        onOffered(data);
        return;
      }
      setError(problemMessage(problem, t, { language, fallback: t("error.generic") }));
      // The time may have just gone: ask again so the sheet shows what is free now.
      setChosen(null);
      setAttempt((n) => n + 1);
    } catch {
      setError(t("error.offline"));
    } finally {
      setBusy(false);
    }
  }

  const times = result?.kind === "ready" ? result.times : [];
  const shown = dayToShow(day, from, times, zone);
  const parts = timesByPart(times, shown, zone);
  const columns = fontScale > 1.3 ? 2 : 3;
  const prefs = { ...display, timeZone: zone };
  const picked = chosen ? whenOf(chosen.start, display, zone) : null;
  // The bar has one line: the day without weekday and year, in both calendars.
  const shortDay = chosen ? formatDualDate(chosen.start, prefs, { year: false }) : null;

  return (
    <BottomSheet
      visible={entry !== null}
      onClose={close}
      title={t("waitlist-by-hand.title")}
      closeLabel={t("waitlist-by-hand.close")}
      footer={
        <Bleed>
          <StickyActionBar
            price={picked ? picked.time.primary : undefined}
            summary={
              picked
                ? [`${shortDay?.primary} · ${shortDay?.secondary}`, chosen?.staffName]
                    .filter(Boolean)
                    .join(" · ")
                : undefined
            }
            label={t("waitlist-by-hand.confirm")}
            disabled={!chosen}
            loading={busy}
            onPress={() => void offer()}
          />
        </Bleed>
      }
    >
      {entry ? (
        <View style={{ gap: space[1] }}>
          <Text role="bodyStrong">
            {entry.customerName
              ? t("waitlist-by-hand.for", {
                  name: entry.customerName,
                  service: pick(entry.serviceName, language),
                })
              : pick(entry.serviceName, language)}
          </Text>
          <Text role="bodySmall" tone="muted">
            {t("waitlist-by-hand.asked", {
              when: [waitlistWhen(entry.days, entry.parts, language, t), entry.staffName]
                .filter(Boolean)
                .join(" · "),
            })}
          </Text>
        </View>
      ) : null}
      <Text role="bodySmall" tone="muted">
        {t("waitlist-by-hand.intro")}
      </Text>
      <Days
        from={from}
        selected={shown}
        withTimes={result?.kind === "ready" ? daysWithTimes(times, zone) : null}
        zone={zone}
        onSelect={(d) => {
          setDay(d);
          setChosen(null);
        }}
      />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[2] }}>
        <Button
          variant="tertiary"
          size="sm"
          label={t("waitlist-by-hand.earlier")}
          disabled={from <= today}
          onPress={() => week(earlierWeek(from, today))}
        />
        <Button
          variant="tertiary"
          size="sm"
          label={t("waitlist-by-hand.later")}
          onPress={() => week(addDays(from, 7))}
        />
      </View>
      {error ? <Banner tone="danger">{error}</Banner> : null}
      {result === null ? (
        <View style={{ gap: space[2] }} accessibilityLabel={t("booking.time.loading")}>
          {[0, 1].map((r) => (
            <View key={r} style={{ flexDirection: "row", gap: space[2] }}>
              {Array.from({ length: columns }, (_, c) => (
                <View key={c} style={{ flex: 1 }}>
                  <Skeleton height={56} />
                </View>
              ))}
            </View>
          ))}
        </View>
      ) : result.kind === "error" ? (
        <View style={{ gap: space[3] }}>
          <Banner tone="danger">
            {result.offline ? t("error.offline") : t("waitlist-by-hand.loadError")}
          </Banner>
          <Button
            variant="secondary"
            label={t("action.retry")}
            onPress={() => setAttempt((n) => n + 1)}
          />
        </View>
      ) : times.length === 0 ? (
        <Text role="body" tone="muted">
          {t("waitlist-by-hand.emptyWeek")}
        </Text>
      ) : parts.length === 0 ? (
        <Text role="body" tone="muted">
          {t("waitlist-by-hand.emptyDay")}
        </Text>
      ) : (
        parts.map(({ part, times: inPart }) => {
          const rows: FreeTime[][] = [];
          for (let i = 0; i < inPart.length; i += columns) rows.push(inPart.slice(i, i + columns));
          return (
            <View key={part} style={{ gap: space[3] }}>
              <Text role="title2" accessibilityRole="header">
                {t(`booking.time.${part}`)}
              </Text>
              <View style={{ gap: space[2] }}>
                {rows.map((row) => (
                  <View key={row[0]!.start} style={{ flexDirection: "row", gap: space[2] }}>
                    {Array.from({ length: columns }, (_, c) => {
                      const s = row[c];
                      return (
                        <View key={c} style={{ flex: 1 }}>
                          {s ? (
                            <TimeSlot
                              fill
                              value={staffDualTime(s.start, prefs)}
                              selected={chosen?.start === s.start && chosen.staffId === s.staffId}
                              onPress={() => setChosen(s)}
                            />
                          ) : null}
                        </View>
                      );
                    })}
                  </View>
                ))}
              </View>
            </View>
          );
        })
      )}
    </BottomSheet>
  );
}
