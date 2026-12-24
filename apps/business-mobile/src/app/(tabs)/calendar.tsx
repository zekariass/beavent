import {
  defaultDisplayPreferences,
  formatStandardTime,
  formatDualDate,
  toEthiopianTime,
  zoned,
} from "@beavent/calendar";
import {
  Banner,
  Button,
  Chip,
  EmptyState,
  IconButton,
  Screen,
  ScreenTitle,
  Section,
  SignInPanel,
  SkeletonRows,
  Text,
  useApp,
} from "@beavent/native";
import { layout, radius, space } from "@beavent/ui";
import { addDays, calendarLanguage, localDateOf, todayIn } from "@beavent/venue";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, ScrollView, View, useWindowDimensions } from "react-native";

import { ClassRow, classTitle, useClassFacts, type ClassDate } from "@/components/class-row";
import { ProblemState } from "@/components/problem-state";
import { useClockText, useRange, useServiceName } from "@/components/visit";
import { VisitRow, staffNames } from "@/components/visit-row";
import { useCalendar, type CalendarData } from "@/hooks/use-calendar";
import { PlaceChips } from "@/components/place-chips";
import { useWorkspace } from "@/hooks/use-workspace";
import { entriesOfDay } from "@/logic/classes";
import { mondayOf } from "@/logic/today";

/** Points per minute: a 15-minute slot is 18 pt. */
const PX = 1.2;

/**
 * Calendar (BZ2): the day strip, Day or Week. Day is one day at the location, a column per person (about two on a
 * phone, scrolling sideways), working time on the page colour, visits as tinted blocks with a leading bar (requests in
 * the warning tint, processing time lighter) and a line at the current time. Week lists the seven days with their
 * visits. A visit opens its detail. When the calendar cannot be loaded the screen says so, offers a retry and, when one
 * was loaded before, its saved view (BST5).
 */
export default function CalendarScreen() {
  const { t, language } = useApp();
  const router = useRouter();
  const [attempt, setAttempt] = useState(0);
  const workspace = useWorkspace(attempt);
  const zone = workspace.state === "ready" ? workspace.location.timezone : "Africa/Addis_Ababa";
  const today = todayIn(zone);
  const [date, setDate] = useState(() => todayIn(zone));
  const [view, setView] = useState<"day" | "week">("day");
  const [showSaved, setShowSaved] = useState(false);
  const from = view === "week" ? mondayOf(date, addDays) : date;
  const to = view === "week" ? addDays(from, 6) : date;
  const calendar = useCalendar(workspace, from, to);
  const clockText = useClockText(zone);
  const prefs = defaultDisplayPreferences(calendarLanguage(language), zone);
  const title = (() => {
    const [y, m, day] = from.split("-").map(Number) as [number, number, number];
    return formatDualDate({ year: y, month: m, day }, prefs, { weekday: true });
  })();

  // The minute of the "now" line moves on its own.
  const [now, setNow] = useState(() => Date.now());
  useFocusEffect(
    useCallback(() => {
      setNow(Date.now());
      const timer = setInterval(() => setNow(Date.now()), 30_000);
      return () => clearInterval(timer);
    }, []),
  );

  // A class date opens its event with that date chosen (the screen of the door, sales and controls of that date).
  const openClass = (c: ClassDate) => {
    if (workspace.state === "ready")
      router.push(`/event/${workspace.orgId}/${c.eventId}?d=${c.occurrenceId}`);
  };
  const step = view === "week" ? 7 : 1;
  const shown: CalendarData | null =
    calendar.data ?? (showSaved && calendar.saved ? calendar.saved.data : null);
  const savedShown = calendar.data === null && shown !== null;
  const waitingForFirst =
    workspace.state === "loading" ||
    (workspace.state === "ready" && shown === null && calendar.problem === null);
  const failed = shown === null && (calendar.problem === "error" || calendar.problem === "offline");

  return (
    <Screen inTabs>
      <View style={{ gap: space[3] }}>
        {workspace.state === "ready" || workspace.state === "loading" ? (
          <View
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              alignItems: "center",
              gap: space[2],
            }}
          >
            <IconButton
              variant="plain"
              icon="chevronBack"
              label={t("portal.calendar.previous")}
              onPress={() => setDate(addDays(date, -step))}
            />
            <View style={{ flexShrink: 1, gap: space[0.5] }}>
              <Text role="title2" accessibilityRole="header" numeric>
                {title.primary}
              </Text>
              <Text role="caption" tone="muted">
                {title.secondary}
              </Text>
            </View>
            <IconButton
              variant="plain"
              icon="chevron"
              label={t("portal.calendar.next")}
              onPress={() => setDate(addDays(date, step))}
            />
            <View style={{ flex: 1 }} />
            <View style={{ flexDirection: "row", gap: space[2] }}>
              {(["day", "week"] as const).map((v) => (
                <Chip
                  key={v}
                  selected={view === v}
                  label={t(v === "day" ? "mobile.calendar.day" : "mobile.calendar.week")}
                  onPress={() => setView(v)}
                />
              ))}
            </View>
          </View>
        ) : (
          <ScreenTitle>{t("nav.calendar")}</ScreenTitle>
        )}
        {date !== today && workspace.state === "ready" ? (
          <View style={{ alignSelf: "flex-start" }}>
            <Button
              size="sm"
              variant="tertiary"
              flush
              label={t("portal.calendar.today")}
              onPress={() => setDate(today)}
            />
          </View>
        ) : null}
        <PlaceChips workspace={workspace} />
        {workspace.state === "signed-out" ? (
          <SignInPanel />
        ) : workspace.state === "error" ? (
          <ProblemState
            title={t("mobile.calendar.errorTitle")}
            body={t("mobile.calendar.errorBody")}
            retryLabel={t("action.retry")}
            onRetry={() => setAttempt((n) => n + 1)}
          />
        ) : workspace.state === "no-businesses" ? (
          <EmptyState title={t("mobile.schedule.noBusinesses")} />
        ) : (
          <>
            {savedShown && calendar.saved ? (
              <Banner tone="warning">
                {t("mobile.calendar.savedBanner", { time: clockText(calendar.saved.at) })}
              </Banner>
            ) : calendar.problem && calendar.data ? (
              <Banner tone="warning">
                {t("mobile.today.stale", { time: clockText(calendar.at ?? now) })}
              </Banner>
            ) : null}
            {waitingForFirst ? (
              <SkeletonRows count={5} />
            ) : failed ? (
              <ProblemState
                title={t("mobile.calendar.errorTitle")}
                body={
                  calendar.problem === "offline"
                    ? t("error.offline")
                    : t("mobile.calendar.errorBody")
                }
                retryLabel={t("action.retry")}
                onRetry={() => {
                  setShowSaved(false);
                  calendar.reload();
                }}
                {...(calendar.saved
                  ? {
                      alt: {
                        label: t("mobile.calendar.savedView"),
                        onPress: () => setShowSaved(true),
                      },
                      caption: t("mobile.calendar.updated", {
                        time: clockText(calendar.saved.at),
                      }),
                    }
                  : {})}
              />
            ) : calendar.problem === "forbidden" ? (
              <Banner tone="info">{t("mobile.today.noCalendar")}</Banner>
            ) : shown && view === "day" ? (
              <DayGrid
                calendar={shown}
                zone={zone}
                today={today}
                now={now}
                onOpenClass={openClass}
              />
            ) : shown ? (
              <WeekList
                calendar={shown}
                zone={zone}
                onOpenClass={openClass}
                onOpenDay={(d) => {
                  setDate(d);
                  setView("day");
                }}
              />
            ) : null}
          </>
        )}
      </View>
    </Screen>
  );
}

/** The seven days of a week answer, each with its visits and class dates in time order. */
function WeekList({
  calendar,
  zone,
  onOpenDay,
  onOpenClass,
}: {
  calendar: CalendarData;
  zone: string;
  onOpenDay: (date: string) => void;
  onOpenClass: (cls: ClassDate) => void;
}) {
  const { t, language } = useApp();
  const router = useRouter();
  const staff = staffNames(calendar.staff);
  const prefs = defaultDisplayPreferences(calendarLanguage(language), zone);
  const days = Array.from({ length: 7 }, (_, i) => addDays(calendar.from, i));
  return (
    <>
      {days.map((d) => {
        const entries = entriesOfDay(calendar.appointments, calendar.classes, d, zone, localDateOf);
        const hasClass = entries.some((e) => e.kind === "class");
        const [y, m, day] = d.split("-").map(Number) as [number, number, number];
        const text = formatDualDate({ year: y, month: m, day }, prefs, { weekday: true });
        return (
          <Section
            key={d}
            title={text.primary}
            action={{
              label: hasClass
                ? t("mobile.calendar.dayItems", { count: entries.length })
                : t("mobile.calendar.dayCount", { count: entries.length }),
              onPress: () => onOpenDay(d),
            }}
          >
            {entries.length === 0 ? (
              <Text role="body" tone="muted">
                {t("mobile.calendar.weekEmpty")}
              </Text>
            ) : (
              <View>
                {entries.map((entry, index) =>
                  entry.kind === "class" ? (
                    <ClassRow
                      key={`class-${entry.id}`}
                      first={index === 0}
                      cls={entry.cls}
                      zone={zone}
                      onPress={() => onOpenClass(entry.cls)}
                    />
                  ) : (
                    <VisitRow
                      key={entry.id}
                      first={index === 0}
                      visit={entry.visit}
                      staff={staff}
                      zone={zone}
                      onPress={() => router.push(`/visit/${entry.id}?date=${d}`)}
                    />
                  ),
                )}
              </View>
            )}
          </Section>
        );
      })}
    </>
  );
}

/** One day as columns per person: working time, blocks, classes and visits, and the current time. */
function DayGrid({
  calendar,
  zone,
  today,
  now,
  onOpenClass,
}: {
  calendar: CalendarData;
  zone: string;
  today: string;
  now: number;
  onOpenClass: (cls: ClassDate) => void;
}) {
  const { t, language, colors } = useApp();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const range = useRange(zone);
  const nameOf = useServiceName();
  const classFacts = useClassFacts();
  const date = calendar.from;

  const minutesOf = (instant: string) => {
    const local = localDateOf(instant, zone);
    if (local < date) return 0;
    if (local > date) return 24 * 60;
    const z = zoned(instant, zone);
    return z.hour * 60 + z.minute;
  };
  const marks = [
    ...calendar.staff.flatMap((s) => s.working.flatMap((w) => [w.start, w.end])),
    ...calendar.appointments.flatMap((a) => [a.start, a.end]),
    ...(calendar.classes ?? []).flatMap((c) => [c.start, c.end]),
  ].map(minutesOf);
  const first = Math.min(8 * 60, ...marks.map((x) => Math.floor(x / 60) * 60));
  const last = Math.max(20 * 60, ...marks.map((x) => Math.ceil(x / 60) * 60));
  const top = (instant: string) => (minutesOf(instant) - first) * PX;
  const span = (a: string, b: string) => Math.max((minutesOf(b) - minutesOf(a)) * PX, 16);
  // A block under an hour has room for the time and the name only: a third line would be cut off (Ge'ez needs more room).
  const tallEnough = (a: string, b: string) => span(a, b) >= 60 * PX;
  const hours = Array.from({ length: (last - first) / 60 }, (_, i) => first + i * 60);
  const available = Math.min(width, layout.maxContentWidth) - layout.gutter * 2 - 56;
  // Two people side by side on a phone (scroll for more); one person fills the width.
  const columnWidth = calendar.staff.length === 1 ? available : Math.max(140, available / 2);
  // The current time, on today only and only inside the hours shown.
  const nowMinute =
    date === today && localDateOf(new Date(now).toISOString(), zone) === date
      ? minutesOf(new Date(now).toISOString())
      : null;
  const nowTop =
    nowMinute !== null && nowMinute >= first && nowMinute <= last ? (nowMinute - first) * PX : null;

  if (calendar.staff.length === 0) return <EmptyState title={t("portal.calendar.noTeam")} />;
  return (
    <View>
      {calendar.appointments.length === 0 && (calendar.classes ?? []).length === 0 ? (
        <Text role="body" tone="muted" style={{ paddingBottom: space[3] }}>
          {t("portal.calendar.empty")}
        </Text>
      ) : null}
      <View style={{ flexDirection: "row" }}>
        <View style={{ width: 56, paddingTop: 40 }}>
          <View style={{ height: (last - first) * PX }}>
            {nowTop !== null ? (
              <View
                style={{
                  position: "absolute",
                  top: nowTop - 8,
                  start: 0,
                  end: 0,
                  zIndex: 1,
                  backgroundColor: colors.background,
                }}
              >
                <Text role="caption" tone="danger">
                  {t("mobile.today.now")}
                </Text>
              </View>
            ) : null}
            {hours.map((h) => (
              <View key={h} style={{ position: "absolute", top: (h - first) * PX - 8 }}>
                <Text role="caption" numeric>
                  {formatStandardTime(Math.floor(h / 60), 0).replace(":00", "")}
                </Text>
                <Text role="caption" tone="subtle" numeric>
                  {toEthiopianTime(Math.floor(h / 60), 0).hour}
                </Text>
              </View>
            ))}
          </View>
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          {calendar.staff.map((person) => (
            <View
              key={person.staffId}
              style={{ width: columnWidth, borderStartWidth: 1, borderColor: colors.border }}
            >
              <View style={{ height: 40, justifyContent: "center", paddingHorizontal: space[2] }}>
                <Text role="labelStrong" lines={1}>
                  {person.name}
                </Text>
              </View>
              <View style={{ height: (last - first) * PX, backgroundColor: colors.surface }}>
                {person.working
                  .filter((w) => localDateOf(w.start, zone) === date)
                  .map((w) => (
                    <View
                      key={w.start}
                      style={{
                        position: "absolute",
                        start: 0,
                        end: 0,
                        top: top(w.start),
                        height: span(w.start, w.end),
                        backgroundColor: colors.background,
                      }}
                    />
                  ))}
                {hours.map((h) => (
                  <View
                    key={h}
                    style={{
                      position: "absolute",
                      start: 0,
                      end: 0,
                      top: (h - first) * PX,
                      height: 1,
                      backgroundColor: colors.border,
                    }}
                  />
                ))}
                {calendar.blocks
                  .filter((b) => b.staffId === person.staffId)
                  .map((b) => (
                    <View
                      key={b.id}
                      style={{
                        position: "absolute",
                        start: 4,
                        end: 4,
                        top: top(b.start),
                        height: span(b.start, b.end),
                        borderRadius: radius.md,
                        borderWidth: 1,
                        borderColor: colors.border,
                        backgroundColor: colors.surface,
                        padding: space[1],
                      }}
                    >
                      <Text role="caption" tone="muted" lines={1}>
                        {b.title ??
                          t(
                            `portal.calendar.reason.${b.reason === "TIME_OFF" || b.reason === "MAINTENANCE" ? "OTHER" : b.reason}`,
                          )}
                      </Text>
                    </View>
                  ))}
                {(calendar.classes ?? [])
                  .filter((c) => c.staffId === person.staffId)
                  .map((c) => {
                    const title = classTitle(c, language);
                    const time = range(c.start, c.end);
                    return (
                      <Pressable
                        key={c.occurrenceId}
                        accessibilityRole="button"
                        accessibilityLabel={`${t("portal.calendar.classOpen", { title })}, ${time.primary}`}
                        onPress={() => onOpenClass(c)}
                        style={{
                          position: "absolute",
                          start: 4,
                          end: 4,
                          top: top(c.start),
                          height: span(c.start, c.end),
                          borderRadius: radius.md,
                          borderWidth: 1,
                          borderStartWidth: 3,
                          borderColor: colors.border,
                          borderStartColor: colors.primary,
                          backgroundColor: colors.surface,
                          padding: space[1],
                          overflow: "hidden",
                        }}
                      >
                        <Text role="labelStrong" lines={1}>
                          {title}
                        </Text>
                        <Text role="caption" tone="muted" numeric lines={1}>
                          {time.primary}
                        </Text>
                        {tallEnough(c.start, c.end) ? (
                          <Text role="caption" tone="muted" lines={1}>
                            {classFacts(c)}
                          </Text>
                        ) : null}
                      </Pressable>
                    );
                  })}
                {calendar.appointments.flatMap((visit) =>
                  visit.items
                    .filter((i) => i.staffId === person.staffId)
                    .map((item) => {
                      const requested = visit.status === "REQUESTED";
                      const done = visit.status === "COMPLETED" || visit.status === "NO_SHOW";
                      return (
                        <Pressable
                          key={item.id}
                          accessibilityRole="button"
                          accessibilityLabel={`${visit.customer.name}, ${range(item.start, item.end).primary}`}
                          onPress={() => router.push(`/visit/${visit.id}?date=${date}`)}
                          style={{
                            position: "absolute",
                            start: 4,
                            end: 4,
                            top: top(item.start),
                            height: span(item.start, item.end),
                            borderRadius: radius.md,
                            borderStartWidth: 3,
                            borderStartColor: requested
                              ? colors.warning
                              : done
                                ? colors.borderStrong
                                : colors.primary,
                            backgroundColor: requested
                              ? colors.warningSubtle
                              : done
                                ? colors.surface
                                : colors.primarySubtle,
                            padding: space[1],
                            overflow: "hidden",
                            opacity: done ? 0.65 : 1,
                          }}
                        >
                          {item.stages
                            .filter((s) => !s.staffBusy)
                            .map((s) => (
                              <View
                                key={s.start}
                                style={{
                                  position: "absolute",
                                  start: 0,
                                  end: 0,
                                  top: top(s.start) - top(item.start),
                                  height: span(s.start, s.end),
                                  backgroundColor: colors.background,
                                  opacity: 0.6,
                                }}
                              />
                            ))}
                          <Text role="labelStrong" lines={1}>
                            {visit.customer.name}
                          </Text>
                          <Text role="caption" tone="muted" numeric lines={1}>
                            {[
                              requested ? t("status.REQUESTED") : null,
                              tallEnough(item.start, item.end) ? nameOf(item) : null,
                              range(item.start).primary,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </Text>
                        </Pressable>
                      );
                    }),
                )}
                {nowTop !== null ? (
                  <View
                    accessible
                    accessibilityLabel={t("mobile.today.now")}
                    style={{
                      position: "absolute",
                      start: 0,
                      end: 0,
                      top: nowTop - 1,
                      height: 2,
                      backgroundColor: colors.danger,
                    }}
                  />
                ) : null}
              </View>
            </View>
          ))}
        </ScrollView>
      </View>
    </View>
  );
}
