import type { Schemas } from "@beavent/api-client";
import { formatDualDate, formatDualTime } from "@beavent/calendar";
import { formatDuration } from "@beavent/i18n";
import {
  Banner,
  BottomSheet,
  Button,
  Divider,
  EmptyState,
  Screen,
  SignInPanel,
  SkeletonRows,
  Text,
  useApp,
  webUrl,
} from "@beavent/native";
import { space } from "@beavent/ui";
import { addDays, localDateOf, price, termsSentences, todayIn } from "@beavent/venue";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Linking, View } from "react-native";

import { ACTION_BAR_SPACE, ActionBar } from "@/components/booking/action-bar";
import { TakenSheet } from "@/components/booking/taken-sheet";
import { DayStrip, TimeGrid } from "@/components/time-picker";
import { AddToCalendar } from "@/components/calendar/add-to-calendar";
import { useMenuNames } from "@/hooks/use-menu-names";

type Appointment = Schemas["AppointmentDetail"];
type Load = Appointment | "error" | "offline" | "gone" | null;

/**
 * Reschedule (S-12, Figma B10 and ST8): the time step for the same services and person, the current time beside the new
 * one in both conventions, the booking's terms, a confirmation sheet, "that time was just taken" with the closest free
 * times, and the moved booking. Every state: loading, error with retry, offline, signed out, cannot move.
 */
export default function RescheduleScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { api, t, signedIn } = useApp();
  const [a, setA] = useState<Load>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (signedIn !== true) return;
    let cancelled = false;
    api
      .GET("/v1/me/appointments/{appointmentId}", { params: { path: { appointmentId: id! } } })
      .then(({ data, response }) => {
        if (!cancelled) setA(data ?? (response.status === 404 ? "gone" : "error"));
      })
      .catch(() => !cancelled && setA("offline"));
    return () => {
      cancelled = true;
    };
  }, [api, id, signedIn, attempt]);
  const retry = () => {
    setA(null);
    setAttempt((n) => n + 1);
  };
  const header = <Stack.Screen options={{ title: t("appointment.reschedule") }} />;

  if (signedIn === false)
    return (
      <Screen edges={[]}>
        {header}
        <Text role="body">{t("reschedule.signedOut")}</Text>
        <SignInPanel />
      </Screen>
    );
  if (a === "error" || a === "offline" || a === "gone")
    return (
      <Screen edges={[]}>
        {header}
        <EmptyState
          title={a === "gone" ? t("reschedule.gone") : t("error.generic")}
          body={a === "offline" ? t("error.offline") : undefined}
          action={a === "gone" ? undefined : { label: t("action.retry"), onPress: retry }}
        />
      </Screen>
    );
  if (!a)
    return (
      <Screen edges={[]}>
        {header}
        <SkeletonRows count={4} />
      </Screen>
    );
  if (!a.canReschedule)
    return (
      <Screen edges={[]}>
        {header}
        <EmptyState title={t("reschedule.cannot.title")} body={t("appointment.callToChange")} />
        {a.place?.phone ? (
          <View style={{ alignSelf: "flex-start" }}>
            <Button
              variant="secondary"
              label={t("venue.call")}
              onPress={() => Linking.openURL(`tel:${a.place!.phone}`).catch(() => undefined)}
            />
          </View>
        ) : null}
      </Screen>
    );
  return <Picker appointment={a} />;
}

/** Two columns, the time now and the new one, each in both conventions (DD7). */
function NowAndNew({ now, next, zone }: { now: string; next: string | null; zone: string }) {
  const { t, colors, display } = useApp();
  const prefs = { ...display, timeZone: zone };
  const column = (label: string, iso: string | null) => (
    <View style={{ flex: 1, gap: space[1] }}>
      <Text role="caption" tone="muted">
        {label}
      </Text>
      {iso ? (
        <>
          <Text role="label">{formatDualDate(iso, prefs, { weekday: true }).primary}</Text>
          <Text role="title2" numeric>
            {formatDualTime(iso, prefs).primary}
          </Text>
          <Text role="caption" tone="muted">
            {formatDualDate(iso, prefs, { weekday: true }).secondary} ·{" "}
            {formatDualTime(iso, prefs).secondary}
          </Text>
        </>
      ) : (
        <Text role="body" tone="muted">
          {t("reschedule.choose")}
        </Text>
      )}
    </View>
  );
  return (
    <View style={{ flexDirection: "row", gap: space[4] }}>
      {column(t("reschedule.now"), now)}
      <View style={{ width: 1, backgroundColor: colors.border }} />
      {column(t("reschedule.new"), next)}
    </View>
  );
}

function Picker({ appointment }: { appointment: Appointment }) {
  const { api, t, language, display } = useApp();
  const router = useRouter();
  const zone = appointment.timezone;
  const prefs = { ...display, timeZone: zone };
  const choices = appointment.booking.items.map((i) => ({
    variantId: i.variantId,
    addonIds: i.addons.map((x) => x.id),
    ...(i.staffRequested ? { staffId: i.staffId } : {}),
  }));
  const key = JSON.stringify(choices);
  const firstDay = todayIn(zone);
  const [weekStart, setWeekStart] = useState(firstDay);
  const [pickedDay, setDay] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{
    key: string;
    slots: Schemas["AvailabilitySlot"][];
  } | null>(null);
  // The last day that can be booked online (`bookableUntil`): later weeks are not offered.
  const [until, setUntil] = useState<string | undefined>(undefined);
  const [timesError, setTimesError] = useState<"error" | "offline" | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [taken, setTaken] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [moved, setMoved] = useState<Appointment | null>(null);
  const question = `${key}|${weekStart}|${attempt}`;
  const slots = loaded?.key === question ? loaded.slots : null;

  useEffect(() => {
    let cancelled = false;
    api
      .POST("/v1/public/locations/{locationId}/availability", {
        params: { path: { locationId: appointment.booking.locationId } },
        body: { items: JSON.parse(key), from: weekStart, to: addDays(weekStart, 6) },
      })
      .then(({ data }) => {
        if (cancelled) return;
        if (data) {
          setTimesError(null);
          setUntil(data.bookableUntil);
          setLoaded({ key: question, slots: data.slots });
        } else setTimesError("error");
      })
      .catch(() => !cancelled && setTimesError("offline"));
    return () => {
      cancelled = true;
    };
  }, [api, appointment.booking.locationId, key, weekStart, question]);
  const reload = useCallback(() => {
    setTimesError(null);
    setAttempt((n) => n + 1);
  }, []);

  const offered = (slots ?? []).filter((s) => s.start !== appointment.start);
  const withTimes = new Set(offered.map((s) => localDateOf(s.start, zone)));
  const day = pickedDay ?? [...withTimes].sort()[0] ?? weekStart;
  const daySlots = offered.filter((s) => localDateOf(s.start, zone) === day);
  const who = [...new Set(appointment.booking.items.map((i) => i.staffName))].join(", ");
  // Booked items keep the business's language; the menu gives the reader's (the summary and the calendar entry).
  const menu = useMenuNames(appointment.place ? [appointment.place] : []);
  const names = appointment.booking.items
    .map((i) =>
      [
        menu.get(i.variantId)?.service ?? i.serviceName,
        menu.get(i.variantId)?.variant ?? i.variantName,
      ]
        .filter(Boolean)
        .join(" · "),
    )
    .join(", ");
  const business = appointment.place?.businessName ?? "";
  const terms = termsSentences(appointment.booking.policy, zone, language, t);
  const total = price(appointment.booking.totalMinor, appointment.booking.currency, language);

  async function move() {
    if (!chosen) return;
    setBusy(true);
    setError(null);
    try {
      const { data, error: problem } = await api.POST(
        "/v1/me/appointments/{appointmentId}/reschedule",
        {
          params: { path: { appointmentId: appointment.id } },
          body: { start: chosen },
        },
      );
      if (data) setMoved(data);
      else if (problem && "code" in problem && problem.code === "SLOT_TAKEN") {
        setConfirming(false);
        setTaken(chosen);
        setChosen(null);
        reload();
      } else if (problem && "code" in problem && problem.code === "PATCH_TEST_REQUIRED") {
        setError(t("booking.patchTest"));
      } else setError(t("booking.error"));
    } catch {
      setError(t("error.offline"));
    } finally {
      setBusy(false);
    }
  }

  if (moved) {
    const date = formatDualDate(moved.start, prefs, { weekday: true });
    const time = formatDualTime(moved.start, prefs);
    return (
      <Screen edges={[]}>
        <Stack.Screen options={{ title: "", headerBackVisible: false }} />
        <Text role="title1" accessibilityRole="header" accessibilityLiveRegion="polite">
          {t("reschedule.done.title")}
        </Text>
        <View style={{ gap: space[1] }}>
          <Text role="bodyStrong">{business}</Text>
          <Text role="body">
            {date.primary} · {time.primary}
          </Text>
          <Text role="caption" tone="muted">
            {date.secondary} · {time.secondary}
          </Text>
        </View>
        <Text role="body" tone="muted">
          {t("reschedule.done.message", { business })}
        </Text>
        <AddToCalendar
          calendarPath={moved.calendarPath}
          event={{
            title: `${business}: ${names}`,
            start: moved.start,
            end: moved.end,
            location: [business, moved.place?.landmark].filter(Boolean).join(", "),
            details: t("booking.done.reference", { reference: moved.reference }),
            url: webUrl(`/${language}/account/bookings/${moved.id}`),
            timeZone: zone,
          }}
        >
          {(open) => (
            <Button
              block
              variant="secondary"
              label={t("booking.done.addToCalendar")}
              onPress={open}
            />
          )}
        </AddToCalendar>
        <Button block label={t("appointment.title")} onPress={() => router.back()} />
      </Screen>
    );
  }

  return (
    <View style={{ flex: 1 }}>
      <Screen edges={[]}>
        <Stack.Screen options={{ title: t("appointment.reschedule") }} />
        <Text role="title1" accessibilityRole="header">
          {t("reschedule.title")}
        </Text>
        <View style={{ gap: space[1] }}>
          <Text role="bodyStrong">{business}</Text>
          <Text role="label" tone="muted">
            {[
              names,
              formatDuration(
                Math.round((Date.parse(appointment.end) - Date.parse(appointment.start)) / 60000),
                t,
              ),
              who ? t("booking.review.with", { name: who }) : "",
            ]
              .filter(Boolean)
              .join(" · ")}
          </Text>
        </View>
        <NowAndNew now={appointment.start} next={chosen} zone={zone} />
        {terms.length > 0 ? (
          <View style={{ gap: space[1] }}>
            <Text role="label" tone="muted">
              {t("reschedule.termsTitle")}
            </Text>
            {terms.map((line) => (
              <Text key={line} role="body">
                {line}
              </Text>
            ))}
          </View>
        ) : null}
        <Divider inset={0} />
        <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
          <Button
            flush
            variant="tertiary"
            size="sm"
            label={`‹ ${t("booking.time.earlierWeek")}`}
            disabled={weekStart <= firstDay}
            onPress={() => {
              setWeekStart(addDays(weekStart, -7) < firstDay ? firstDay : addDays(weekStart, -7));
              setDay(null);
              setChosen(null);
            }}
          />
          <Button
            flush="end"
            variant="tertiary"
            size="sm"
            label={`${t("booking.time.laterWeek")} ›`}
            disabled={!!until && addDays(weekStart, 7) > until}
            onPress={() => {
              setWeekStart(addDays(weekStart, 7));
              setDay(null);
              setChosen(null);
            }}
          />
        </View>
        <DayStrip
          from={weekStart}
          selected={day}
          withTimes={slots ? withTimes : null}
          onSelect={(d) => {
            setDay(d);
            setChosen(null);
          }}
        />
        {timesError ? (
          <EmptyState
            title={t("reschedule.timesError")}
            body={timesError === "offline" ? t("error.offline") : undefined}
            action={{ label: t("action.retry"), onPress: reload }}
          />
        ) : slots == null ? (
          <SkeletonRows count={3} />
        ) : daySlots.length === 0 ? (
          <View style={{ gap: space[3], alignItems: "flex-start" }}>
            <Text role="body" tone="muted">
              {withTimes.size === 0 ? t("booking.time.noneThisWeek") : t("booking.time.none")}
            </Text>
            {appointment.place && appointment.booking.items[0] ? (
              <Button
                variant="secondary"
                label={t("waitlist.join")}
                onPress={() =>
                  router.push(
                    `/b/${appointment.place!.businessSlug}/${appointment.place!.locationSlug}/waitlist?variant=${appointment.booking.items[0]!.variantId}&day=${day}${
                      choices[0]?.staffId ? `&staff=${choices[0].staffId}` : ""
                    }`,
                  )
                }
              />
            ) : null}
          </View>
        ) : (
          <TimeGrid slots={daySlots} timeZone={zone} chosen={chosen} onChoose={setChosen} />
        )}
        <View style={{ height: ACTION_BAR_SPACE }} />
      </Screen>

      <TakenSheet
        taken={taken}
        slots={slots}
        timeZone={zone}
        onPick={(start) => {
          setDay(localDateOf(start, zone));
          setChosen(start);
          setTaken(null);
        }}
        onClose={() => setTaken(null)}
      />

      <BottomSheet
        visible={confirming && chosen != null}
        onClose={() => setConfirming(false)}
        title={t("reschedule.confirmTitle")}
        closeLabel={t("booking.close")}
        footer={
          <View style={{ gap: space[2] }}>
            <Button block label={t("appointment.confirmMove")} loading={busy} onPress={move} />
            <Button
              block
              variant="secondary"
              label={t("reschedule.back")}
              disabled={busy}
              onPress={() => setConfirming(false)}
            />
          </View>
        }
      >
        <View style={{ gap: space[4] }}>
          <NowAndNew now={appointment.start} next={chosen} zone={zone} />
          <Text role="body">{t("reschedule.priceKept", { amount: total })}</Text>
          {terms.map((line) => (
            <Text key={line} role="body" tone="muted">
              {line}
            </Text>
          ))}
          {error ? <Banner tone="danger">{error}</Banner> : null}
        </View>
      </BottomSheet>

      <ActionBar
        title={
          chosen
            ? `${formatDualDate(chosen, prefs, { year: false }).primary} · ${formatDualTime(chosen, prefs).primary}`
            : t("reschedule.choose")
        }
        caption={
          chosen
            ? `${formatDualDate(chosen, prefs, { year: false }).secondary} · ${formatDualTime(chosen, prefs).secondary}`
            : total
        }
        label={t("booking.continue")}
        disabled={!chosen}
        onPress={() => {
          setError(null);
          setConfirming(true);
        }}
      />
    </View>
  );
}
