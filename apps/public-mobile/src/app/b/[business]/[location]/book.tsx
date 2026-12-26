import type { Schemas } from "@beavent/api-client";
import { formatDualDate, formatDualTime } from "@beavent/calendar";
import { formatDuration } from "@beavent/i18n";
import {
  Banner,
  Button,
  CheckRow,
  Divider,
  Icon,
  NavBar,
  OptionRow,
  ProgressSteps,
  Screen,
  ServiceRow,
  SignInPanel,
  SkeletonRows,
  Text,
  TextField,
  selectionFeedback,
  useApp,
  webUrl,
} from "@beavent/native";
import { gradient, radius, space } from "@beavent/ui";
import { LinearGradient } from "expo-linear-gradient";
import {
  addDays,
  directionsUrl,
  dualInline,
  localDateOf,
  pick,
  price,
  priceText,
  todayIn,
  type Venue,
  type VenueService,
} from "@beavent/venue";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { Image } from "expo-image";
import { Linking, Pressable, ScrollView, View } from "react-native";

import { ActionBar } from "@/components/booking/action-bar";
import { TakenSheet } from "@/components/booking/taken-sheet";
import { DatePickerSheet } from "@/components/vendors/date-picker";
import { DayStrip, MonthHeading, TimeGrid } from "@/components/time-picker";
import { AddToCalendar } from "@/components/calendar/add-to-calendar";
import {
  itemChoices,
  prosFor,
  showsStaffChoice,
  type ItemChoice,
  type PickedService,
} from "@/lib/staff-choice";

type Picked = PickedService;
type Step = "services" | "time" | "review" | "done";

/**
 * Booking flow in the app (S-06 → S-10b, full-screen modal, DD4): the same steps, rules and wording as the web flow
 * (`apps/web/…/book/BookingFlow.tsx`). Sign-in happens on the review step with the shared phone-code panel (DD10).
 */
/** The current time, read when a hold is taken (an event), not while rendering. */
const clock = () => Date.now();

export default function BookScreen() {
  const { business, location } = useLocalSearchParams<{ business: string; location: string }>();
  const { api, t } = useApp();
  const [venue, setVenue] = useState<Venue | null | "error">(null);
  useEffect(() => {
    let cancelled = false;
    api
      .GET("/v1/public/venues/{businessSlug}/{locationSlug}", {
        params: { path: { businessSlug: business!, locationSlug: location! } },
      })
      .then(({ data }) => !cancelled && setVenue(data ?? "error"))
      .catch(() => !cancelled && setVenue("error"));
    return () => {
      cancelled = true;
    };
  }, [api, business, location]);
  // The flow draws its own bar (`NavBar`); the stack's header is off for this route (`_layout.tsx`), so the loading and
  // error states carry a bar too, with a way out. Toggling the header after loading would remount the screen.
  const router = useRouter();
  const bar = (
    <NavBar
      title={t("booking.services.title")}
      onBack={() => router.back()}
      onClose={() => router.back()}
      backLabel={t("booking.back")}
      closeLabel={t("booking.close")}
    />
  );
  if (venue === "error")
    return (
      <Screen edges={["top"]} header={bar}>
        <Banner tone="danger">{t("venue.error")}</Banner>
      </Screen>
    );
  if (!venue)
    return (
      <Screen edges={["top"]} header={bar}>
        <SkeletonRows count={5} />
      </Screen>
    );
  return <Flow venue={venue} />;
}

function Flow({ venue }: { venue: Venue }) {
  const { api, t, language, colors, signedIn, display } = useApp();
  const router = useRouter();
  const prefs = useMemo(
    () => ({ ...display, timeZone: venue.timezone }),
    [display, venue.timezone],
  );
  const services = useMemo(() => venue.groups.flatMap((g) => g.services), [venue]);
  // Services chosen on the venue page (or tapped in a result row) arrive as `?service=id,id`.
  const { service: preselect } = useLocalSearchParams<{ service?: string }>();
  const [picked, setPicked] = useState<Picked[]>(() =>
    (preselect ?? "")
      .split(",")
      .map((id) => services.find((svc) => svc.id === id))
      .filter((svc): svc is VenueService => !!svc)
      .map((svc) => ({ serviceId: svc.id, variantId: svc.variants[0]!.id, addonIds: [] })),
  );
  const [staffId, setStaffId] = useState<string | null>(null);
  const [step, setStep] = useState<Step>("services");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const pros = prosFor(venue.team, picked);
  // Who does it is chosen on the time step (Figma B10: "With" above the days), so there is no step of its own.
  const steps: Step[] = ["services", "time", "review"];
  const index = steps.indexOf(step);
  const choices = itemChoices(picked, staffId, pros);
  const lines = picked.map((p) => {
    const service = services.find((s) => s.id === p.serviceId)!;
    const variant = service.variants.find((v) => v.id === p.variantId)!;
    return { service, variant, addons: service.addOns.filter((a) => p.addonIds.includes(a.id)) };
  });
  const currency = lines[0]?.variant.currency ?? "ETB";
  const total = lines.reduce(
    (s, l) => s + l.variant.priceMinMinor + l.addons.reduce((x, a) => x + a.priceMinor, 0),
    0,
  );
  const varies = lines.some(
    (l) => l.variant.priceMinMinor !== l.variant.priceMaxMinor || l.variant.priceType === "FROM",
  );
  const minutes = lines.reduce(
    (s, l) => s + l.variant.durationMinutes + l.addons.reduce((x, a) => x + a.durationMinutes, 0),
    0,
  );

  // --- time ------------------------------------------------------------------------------------------------
  const firstDay = todayIn(venue.timezone);
  const [weekStart, setWeekStart] = useState(firstDay);
  const [pickedDay, setDay] = useState<string | null>(null);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{
    key: string;
    slots: Schemas["AvailabilitySlot"][];
  } | null>(null);
  // The last day that can be booked online (`bookableUntil` of the availability answer): the calendar offers no later day.
  const [until, setUntil] = useState<string | undefined>(undefined);
  const [chosen, setChosen] = useState<string | null>(null);
  // The time somebody else booked first (ST8): the sheet offers the closest free ones.
  const [taken, setTaken] = useState<string | null>(null);
  const choiceKey = JSON.stringify(choices);
  const question = `${choiceKey}|${weekStart}|${attempt}`;
  const slots = loaded?.key === question ? loaded.slots : null;
  useEffect(() => {
    if (step !== "time") return;
    let cancelled = false;
    api
      .POST("/v1/public/locations/{locationId}/availability", {
        params: { path: { locationId: venue.locationId } },
        body: {
          items: JSON.parse(choiceKey) as ItemChoice[],
          from: weekStart,
          to: addDays(weekStart, 6),
        },
      })
      .then(({ data }) => {
        if (cancelled) return;
        if (data) {
          setUntil(data.bookableUntil);
          setLoaded({ key: question, slots: data.slots });
        } else setError(t("booking.error"));
      })
      .catch(() => !cancelled && setError(t("booking.error")));
    return () => {
      cancelled = true;
    };
  }, [api, step, weekStart, choiceKey, question, venue.locationId, t]);
  const withTimes = new Set((slots ?? []).map((s) => localDateOf(s.start, venue.timezone)));
  const day = pickedDay ?? [...withTimes].sort()[0] ?? weekStart;
  const daySlots = (slots ?? []).filter((s) => localDateOf(s.start, venue.timezone) === day);

  // --- review ----------------------------------------------------------------------------------------------
  const [hold, setHold] = useState<Schemas["Hold"] | null>(null);
  // When the hold was taken: the free-cancellation window is judged against it, not against every render.
  const [heldAt, setHeldAt] = useState(0);
  const [note, setNote] = useState("");
  const [done, setDone] = useState<Schemas["Appointment"] | null>(null);

  const go = (next: Step) => {
    setError(null);
    setStep(next);
  };
  const back = () => {
    if (step === "review" && hold) {
      void api.DELETE("/v1/public/locations/{locationId}/holds/{holdId}", {
        params: {
          path: { locationId: venue.locationId, holdId: hold.holdId },
          header: { "X-Hold-Key": hold.holderKey },
        },
      });
      setHold(null);
    }
    const previous = steps[index - 1];
    if (previous) go(previous);
    else router.back();
  };

  async function holdChosen() {
    if (!chosen) return;
    setBusy(true);
    const { data, error: problem } = await api.POST("/v1/public/locations/{locationId}/holds", {
      params: { path: { locationId: venue.locationId } },
      body: { items: choices, start: chosen },
    });
    setBusy(false);
    if (data) {
      setHold(data);
      setHeldAt(clock());
      go("review");
    } else if (problem && "code" in problem && problem.code === "SLOT_TAKEN") {
      setTaken(chosen);
      setChosen(null);
      setAttempt((n) => n + 1);
    } else setError(t("booking.error"));
  }

  async function confirm() {
    if (!hold) return;
    setBusy(true);
    const { data, error: problem } = await api.POST("/v1/me/appointments", {
      body: {
        locationId: venue.locationId,
        holdId: hold.holdId,
        holderKey: hold.holderKey,
        ...(note.trim() ? { note: note.trim() } : {}),
      },
    });
    if (data && data.status === "PENDING_PAYMENT") {
      // A deposit is due: the time is held while the person pays on the provider's page, opened outside the app.
      const started = await api
        .POST("/v1/me/appointments/{appointmentId}/payment", {
          params: { path: { appointmentId: data.id } },
          body: { language },
        })
        .catch(() => ({ data: undefined }));
      setBusy(false);
      if (started.data?.redirectUrl)
        await Linking.openURL(started.data.redirectUrl).catch(() => undefined);
      // The booking exists either way: its screen waits for the payment, and pays again if the page did not open.
      router.dismissAll();
      router.push(`/appointment/${data.id}`);
      return;
    }
    setBusy(false);
    if (data) {
      setDone(data);
      go("done");
    } else if (problem && "code" in problem && problem.code === "HOLD_EXPIRED") {
      setHold(null);
      setChosen(null);
      go("time");
      setError(t("booking.review.expired"));
    } else if (problem && "code" in problem && problem.code === "PATCH_TEST_REQUIRED") {
      setError(t("booking.patchTest"));
    } else setError(t("booking.error"));
  }

  const timeText = (iso: string) => formatDualTime(iso, prefs);
  const dateText = (iso: string) => formatDualDate(iso, prefs, { weekday: true });
  // The bar at the foot is short on width: the chosen time reads "December 10 · 9:00 AM" there, not the long date.
  const shortDate = (iso: string) => formatDualDate(iso, prefs, { year: false });
  const requiresApproval = hold?.booking.policy.requiresApproval ?? venue.policy.requiresApproval;
  // A time booked inside the free-cancellation window has no free cancellation: say so instead of a date in the past.
  const freeCancellationOpen = hold
    ? Date.parse(hold.booking.policy.freeCancellationUntil) > heldAt
    : true;
  // A deposit (or full payment) is paid on the provider's page right after booking; the label says so.
  const bookLabel = hold?.payment
    ? hold.payment.atVenueMinor > 0
      ? t("booking.review.payAndBook")
      : t("booking.review.payFullAndBook")
    : requiresApproval
      ? t("booking.review.requestBook")
      : t("booking.review.book");
  const itemName = (variantId: string, fallback: string) => {
    const service = services.find((s) => s.variants.some((v) => v.id === variantId));
    const variant = service?.variants.find((v) => v.id === variantId);
    const option = variant ? pick(variant.name, language) : "";
    return service
      ? option
        ? `${pick(service.name, language)} · ${option}`
        : pick(service.name, language)
      : fallback;
  };

  if (step === "done" && done) {
    const requested = done.status === "REQUESTED";
    return (
      <Screen edges={["top"]}>
        <View style={{ gap: space[3] }}>
          <LinearGradient
            colors={gradient.colors}
            locations={gradient.locations}
            start={gradient.diagonal.start}
            end={gradient.diagonal.end}
            style={{
              width: 72,
              height: 72,
              borderRadius: radius.full,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon name="check" size="lg" tone="onGradient" />
          </LinearGradient>
          <Text role="display" accessibilityRole="header" accessibilityLiveRegion="polite">
            {requested ? t("booking.done.requested") : t("booking.done.booked")}
          </Text>
          <Text role="body" tone="muted">
            {t("booking.done.reference", { reference: done.reference })}
          </Text>
        </View>
        <View style={{ gap: space[1] }}>
          <Text role="title1">{venue.businessName}</Text>
          <Text role="body">
            {dateText(done.booking.start).primary} · {timeText(done.booking.start).primary}
          </Text>
          <Text role="label" tone="muted">
            {dateText(done.booking.start).secondary} · {timeText(done.booking.start).secondary}
          </Text>
          {venue.landmark ? (
            <Text role="bodySmall" tone="muted">
              {venue.landmark}
            </Text>
          ) : null}
        </View>
        <View>
          {done.booking.items.map((i, k) => (
            <View key={i.variantId + i.start}>
              {k > 0 && <Divider inset={0} />}
              <View
                style={{
                  flexDirection: "row",
                  justifyContent: "space-between",
                  paddingVertical: space[3],
                  gap: space[4],
                }}
              >
                <View style={{ flex: 1 }}>
                  <Text role="body">{itemName(i.variantId, i.serviceName)}</Text>
                  <Text role="bodySmall" tone="muted">
                    {t("booking.review.with", { name: i.staffName })}
                  </Text>
                </View>
                <Text role="body" numeric>
                  {price(
                    i.priceMinor + i.addons.reduce((s, a) => s + a.priceMinor, 0),
                    i.currency,
                    language,
                  )}
                </Text>
              </View>
            </View>
          ))}
        </View>
        <View style={{ flexDirection: "row", gap: space[3], alignItems: "flex-start" }}>
          <Icon name="message" tone="textMuted" />
          <Text role="body" tone="muted" style={{ flex: 1 }}>
            {requested ? t("booking.done.requestMessage") : t("booking.done.message")}
          </Text>
        </View>
        <View style={{ gap: space[3] }}>
          <View style={{ flexDirection: "row", gap: space[3] }}>
            <View style={{ flex: 1 }}>
              <AddToCalendar
                calendarPath={undefined}
                event={{
                  title: `${venue.businessName}: ${done.booking.items.map((i) => itemName(i.variantId, i.serviceName)).join(", ")}`,
                  start: done.booking.start,
                  end: done.booking.end,
                  location: [venue.businessName, venue.addressLine ?? venue.landmark]
                    .filter(Boolean)
                    .join(", "),
                  details: t("booking.done.reference", { reference: done.reference }),
                  url: webUrl(`/${language}/account/bookings/${done.id}`),
                  timeZone: venue.timezone,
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
            </View>
            {directionsUrl(venue) ? (
              <View style={{ flex: 1 }}>
                <Button
                  block
                  variant="secondary"
                  label={t("venue.directions")}
                  onPress={() => Linking.openURL(directionsUrl(venue)!).catch(() => undefined)}
                />
              </View>
            ) : null}
          </View>
          <Button
            block
            size="lg"
            label={t("booking.done.viewBookings")}
            onPress={() => {
              router.dismissAll();
              router.navigate("/bookings");
            }}
          />
          <Button
            block
            variant="tertiary"
            label={t("booking.done.backToVenue", { name: venue.businessName })}
            onPress={() => router.back()}
          />
        </View>
      </Screen>
    );
  }

  const primaryAction =
    step === "services"
      ? {
          label: t("booking.continue"),
          disabled: picked.length === 0,
          loading: false,
          onPress: () => go(steps[index + 1]!),
        }
      : step === "time"
        ? {
            label: t("booking.continue"),
            disabled: !chosen || busy,
            loading: false,
            onPress: holdChosen,
          }
        : step === "review" && hold && signedIn
          ? { label: bookLabel, disabled: busy, loading: busy, onPress: confirm }
          : null;
  // What the bar says beside the button: the chosen time on the time step, what is due now on review, else the total.
  const barTitle =
    step === "time" && chosen
      ? `${shortDate(chosen).primary} · ${timeText(chosen).primary}`
      : step === "review" && hold
        ? hold.payment
          ? t("booking.review.dueNow", {
              amount: price(hold.payment.depositMinor, hold.payment.currency, language),
            })
          : price(hold.booking.totalMinor, hold.booking.currency, language)
        : lines.length > 0
          ? varies
            ? t("venue.from", { price: price(total, currency, language) })
            : price(total, currency, language)
          : "";
  const barCaption =
    step === "time" && chosen
      ? `${shortDate(chosen).secondary} · ${timeText(chosen).secondary}`
      : step === "review"
        ? t("booking.review.allIn")
        : lines.length > 0
          ? `${t("booking.services.count", { count: lines.length })} · ${formatDuration(minutes, t)}`
          : t("booking.services.empty");

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <Screen
        edges={["top"]}
        header={
          <View style={{ gap: space[3] }}>
            <NavBar
              title={
                step === "services"
                  ? t("booking.services.title")
                  : step === "time"
                    ? t("booking.time.title")
                    : t("booking.review.title")
              }
              onBack={back}
              onClose={() => router.back()}
              backLabel={t("booking.back")}
              closeLabel={t("booking.close")}
            />
            <ProgressSteps
              step={index + 1}
              total={steps.length}
              text={`${t("booking.step", { n: index + 1, total: steps.length })} · ${venue.businessName}`}
            />
          </View>
        }
      >
        {error ? <Banner tone="danger">{error}</Banner> : null}

        {step === "services" ? (
          <View style={{ gap: space[5] }}>
            {venue.groups.map((group) => (
              <View key={group.id ?? "other"} style={{ gap: space[1] }}>
                {group.id || venue.groups.some((g) => g.id) ? (
                  <Text role="title1" accessibilityRole="header">
                    {group.id ? pick(group.name, language) : t("venue.otherServices")}
                  </Text>
                ) : null}
                {group.services.map((service, k) => (
                  <View key={service.id}>
                    {k > 0 && <Divider inset={0} />}
                    <ServicePick service={service} picked={picked} setPicked={setPicked} />
                  </View>
                ))}
              </View>
            ))}
          </View>
        ) : null}

        {step === "time" ? (
          <View style={{ gap: space[4] }}>
            <View style={{ gap: space[1] }}>
              <Text role="bodyStrong">{venue.businessName}</Text>
              <Text role="label" tone="muted">
                {[
                  lines.map((l) => pick(l.service.name, language)).join(", "),
                  formatDuration(minutes, t),
                  varies
                    ? t("venue.from", { price: price(total, currency, language) })
                    : price(total, currency, language),
                ].join(" · ")}
              </Text>
            </View>
            {showsStaffChoice(pros) ? (
              <View style={{ gap: space[3] }}>
                <Text role="title1" accessibilityRole="header">
                  {t("booking.time.with")}
                </Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={{ marginHorizontal: -space[4] }}
                  contentContainerStyle={{ gap: space[4], paddingHorizontal: space[4] }}
                >
                  {[
                    {
                      id: null,
                      name: t("booking.pro.any"),
                      photo: undefined as string | undefined,
                    },
                    ...pros.map((p) => ({
                      id: p.id,
                      name: p.displayName,
                      photo: p.photo?.variants.w320 ?? p.photo?.url,
                    })),
                  ].map((p) => (
                    <Pro
                      key={p.id ?? "any"}
                      name={p.name}
                      photo={p.photo}
                      anyone={p.id === null}
                      selected={staffId === p.id}
                      onPress={() => {
                        setStaffId(p.id);
                        setChosen(null);
                        setDay(null);
                      }}
                    />
                  ))}
                </ScrollView>
              </View>
            ) : null}
            <View style={{ flexDirection: "row", alignItems: "center", gap: space[3] }}>
              <MonthHeading date={day} />
              <Button
                variant="secondary"
                size="sm"
                icon="calendarDays"
                label={t("nav.calendar")}
                onPress={() => setCalendarOpen(true)}
              />
            </View>
            <DayStrip
              from={weekStart}
              selected={day}
              withTimes={slots ? withTimes : null}
              timeZone={venue.timezone}
              onSelect={(d) => {
                setDay(d);
                setChosen(null);
              }}
            />
            {slots == null ? (
              <SkeletonRows count={3} />
            ) : daySlots.length === 0 ? (
              <View style={{ gap: space[3], alignItems: "flex-start" }}>
                <Text role="body" tone="muted">
                  {withTimes.size === 0 ? t("booking.time.noneThisWeek") : t("booking.time.none")}
                </Text>
                {withTimes.size === 0 && (!until || addDays(weekStart, 7) <= until) ? (
                  <Button
                    flush
                    variant="tertiary"
                    label={`${t("booking.time.laterWeek")} ›`}
                    onPress={() => {
                      setWeekStart(addDays(weekStart, 7));
                      setDay(null);
                      setChosen(null);
                    }}
                  />
                ) : null}
                {picked[0] ? (
                  <Button
                    variant="secondary"
                    label={t("waitlist.join")}
                    onPress={() =>
                      router.push(
                        `/b/${venue.businessSlug}/${venue.locationSlug}/waitlist?variant=${picked[0]!.variantId}&day=${day}${
                          choices[0]?.staffId ? `&staff=${choices[0].staffId}` : ""
                        }`,
                      )
                    }
                  />
                ) : null}
              </View>
            ) : (
              <TimeGrid
                slots={daySlots}
                timeZone={venue.timezone}
                chosen={chosen}
                onChoose={setChosen}
              />
            )}
            {/* The venue's own time, whatever the phone's zone says (Figma M-BK-02). */}
            <View style={{ flexDirection: "row", gap: space[2], alignItems: "center" }}>
              <Icon name="info" size="sm" tone="textMuted" />
              <Text role="caption" tone="muted" style={{ flex: 1 }}>
                {t("booking.time.zone")}
              </Text>
            </View>
            {calendarOpen ? (
              <DatePickerSheet
                visible
                title={t("nav.calendar")}
                value={day}
                min={firstDay}
                max={until}
                onClose={() => setCalendarOpen(false)}
                onPick={(date) => {
                  setWeekStart(date);
                  setDay(date);
                  setChosen(null);
                  setCalendarOpen(false);
                }}
              />
            ) : null}
          </View>
        ) : null}

        {step === "review" && hold ? (
          <View style={{ gap: space[5] }}>
            <View style={{ gap: space[1] }}>
              <Text role="headline" accessibilityRole="header">
                {venue.businessName}
              </Text>
              <Text role="body">
                {dateText(hold.booking.start).primary} · {timeText(hold.booking.start).primary}
              </Text>
              <Text role="label" tone="muted">
                {dateText(hold.booking.start).secondary} · {timeText(hold.booking.start).secondary}
                {" · "}
                {formatDuration(
                  Math.round(
                    (Date.parse(hold.booking.end) - Date.parse(hold.booking.start)) / 60000,
                  ),
                  t,
                )}
              </Text>
            </View>
            <View>
              {hold.booking.items.map((i, k) => (
                <View key={i.variantId + i.start}>
                  {k > 0 && <Divider inset={0} />}
                  <View
                    style={{
                      flexDirection: "row",
                      justifyContent: "space-between",
                      paddingVertical: space[3],
                      gap: space[4],
                    }}
                  >
                    <View style={{ flex: 1 }}>
                      <Text role="body">{itemName(i.variantId, i.serviceName)}</Text>
                      <Text role="bodySmall" tone="muted">
                        {dualInline(timeText(i.start))} ·{" "}
                        {t("booking.review.with", { name: i.staffName })}
                      </Text>
                    </View>
                    <Text role="body" numeric>
                      {price(
                        i.priceMinor + i.addons.reduce((s, a) => s + a.priceMinor, 0),
                        i.currency,
                        language,
                      )}
                    </Text>
                  </View>
                </View>
              ))}
              <Divider inset={0} />
              <View
                style={{
                  flexDirection: "row",
                  justifyContent: "space-between",
                  paddingVertical: space[3],
                }}
              >
                <Text role="bodyStrong">{t("booking.review.allIn")}</Text>
                <Text role="bodyStrong" numeric>
                  {price(hold.booking.totalMinor, hold.booking.currency, language)}
                </Text>
              </View>
              <Divider inset={0} />
            </View>
            {hold.payment ? (
              <View style={{ gap: space[2] }}>
                <Text role="title1" accessibilityRole="header">
                  {t("booking.review.payment")}
                </Text>
                <View>
                  <View
                    style={{
                      flexDirection: "row",
                      justifyContent: "space-between",
                      gap: space[4],
                      paddingVertical: space[3],
                    }}
                  >
                    <Text role="body">{t("booking.review.payNow")}</Text>
                    <Text role="bodyStrong" numeric>
                      {price(hold.payment.depositMinor, hold.payment.currency, language)}
                    </Text>
                  </View>
                  {hold.payment.atVenueMinor > 0 ? (
                    <>
                      <Divider inset={0} />
                      <View
                        style={{
                          flexDirection: "row",
                          justifyContent: "space-between",
                          gap: space[4],
                          paddingVertical: space[3],
                        }}
                      >
                        <Text role="body">{t("booking.review.atVenueAmount")}</Text>
                        <Text role="body" numeric>
                          {price(hold.payment.atVenueMinor, hold.payment.currency, language)}
                        </Text>
                      </View>
                    </>
                  ) : null}
                </View>
                <Text role="bodySmall" tone="muted">
                  {hold.payment.atVenueMinor > 0
                    ? t("booking.review.depositNote")
                    : t("booking.review.fullNote")}
                </Text>
              </View>
            ) : hold.booking.policy.allowPayAtVenue ? (
              <Text role="body">{t("booking.review.payAtVenue")}</Text>
            ) : null}
            <View style={{ gap: space[2] }}>
              {hold.booking.policy.cancellationWindowMinutes > 0 ? (
                <>
                  <Text role="title1" accessibilityRole="header">
                    {t("booking.review.cancellation")}
                  </Text>
                  {freeCancellationOpen ? (
                    <View style={{ flexDirection: "row", gap: space[2], alignItems: "center" }}>
                      <Icon name="success" tone="success" />
                      <Text role="body" style={{ flex: 1 }}>
                        {t("booking.review.freeUntil", {
                          time: `${dateText(hold.booking.policy.freeCancellationUntil).primary}, ${
                            timeText(hold.booking.policy.freeCancellationUntil).primary
                          }`,
                        })}
                      </Text>
                    </View>
                  ) : (
                    <Text role="body">{t("booking.review.freeEnded")}</Text>
                  )}
                  {hold.booking.policy.lateCancelFeePercent ? (
                    <Text role="bodySmall" tone="muted">
                      {t(
                        freeCancellationOpen
                          ? "booking.review.lateFee"
                          : "booking.review.lateFeeNow",
                        {
                          percent: hold.booking.policy.lateCancelFeePercent,
                        },
                      )}
                    </Text>
                  ) : null}
                </>
              ) : null}
              {requiresApproval ? <Text role="body">{t("booking.review.request")}</Text> : null}
            </View>
            <Banner tone="warning" icon="timer">
              {t("booking.review.held", { time: timeText(hold.expiresAt).primary })}
            </Banner>
            <TextField
              label={t("booking.review.note")}
              value={note}
              onChangeText={setNote}
              multiline
            />
            {signedIn ? null : (
              <View style={{ gap: space[3] }}>
                <Text role="body" tone="muted">
                  {t("booking.signIn.intro")}
                </Text>
                <SignInPanel askName />
              </View>
            )}
          </View>
        ) : null}
      </Screen>

      <TakenSheet
        taken={taken}
        slots={slots}
        timeZone={venue.timezone}
        onPick={(start) => {
          setDay(localDateOf(start, venue.timezone));
          setChosen(start);
          setTaken(null);
        }}
        onClose={() => setTaken(null)}
      />

      {primaryAction ? (
        <ActionBar
          title={barTitle}
          caption={barCaption}
          label={primaryAction.label}
          disabled={primaryAction.disabled}
          loading={primaryAction.loading}
          onPress={primaryAction.onPress}
        />
      ) : null}
    </View>
  );
}

/** A service row on the services step: add or remove it; when added, its sizes (radio) and add-ons (checkbox) below. */
function ServicePick({
  service,
  picked,
  setPicked,
}: {
  service: VenueService;
  picked: Picked[];
  setPicked: (p: Picked[]) => void;
}) {
  const { t, language } = useApp();
  const choice = picked.find((p) => p.serviceId === service.id);
  const name = pick(service.name, language);
  const update = (change: Partial<Picked>) =>
    setPicked(picked.map((p) => (p.serviceId === service.id ? { ...p, ...change } : p)));
  const sizes = choice && service.variants.length > 1;
  const addons = choice && service.addOns.length > 0;
  return (
    <ServiceRow
      name={name}
      meta={formatDuration(service.variants[0]!.durationMinutes, t)}
      price={priceText(service.variants, language, t)}
      selected={choice != null}
      addLabel={`${choice ? t("booking.services.remove") : t("booking.services.add")} ${name}`}
      onToggle={() =>
        setPicked(
          choice
            ? picked.filter((p) => p.serviceId !== service.id)
            : [
                ...picked,
                { serviceId: service.id, variantId: service.variants[0]!.id, addonIds: [] },
              ],
        )
      }
    >
      {sizes || addons ? (
        <View style={{ marginHorizontal: -space[4] }}>
          {sizes ? (
            <>
              <Text
                role="labelStrong"
                style={{ paddingHorizontal: space[4], paddingTop: space[2] }}
              >
                {t("booking.services.size")}
              </Text>
              {service.variants.map((v) => (
                <OptionRow
                  key={v.id}
                  title={pick(v.name, language) || formatDuration(v.durationMinutes, t)}
                  subtitle={`${formatDuration(v.durationMinutes, t)} · ${priceText([v], language, t)}`}
                  selected={choice.variantId === v.id}
                  onPress={() => update({ variantId: v.id })}
                />
              ))}
            </>
          ) : null}
          {addons ? (
            <>
              <Text
                role="labelStrong"
                style={{ paddingHorizontal: space[4], paddingTop: space[2] }}
              >
                {t("venue.addons")}
              </Text>
              {service.addOns.map((a) => (
                <CheckRow
                  key={a.id}
                  title={pick(a.name, language)}
                  subtitle={`${a.durationMinutes > 0 ? `+ ${formatDuration(a.durationMinutes, t)} · ` : ""}+ ${price(a.priceMinor, a.currency, language)}`}
                  checked={choice.addonIds.includes(a.id)}
                  onPress={() =>
                    update({
                      addonIds: choice.addonIds.includes(a.id)
                        ? choice.addonIds.filter((x) => x !== a.id)
                        : [...choice.addonIds, a.id],
                    })
                  }
                />
              ))}
            </>
          ) : null}
        </View>
      ) : null}
    </ServiceRow>
  );
}

/** A professional to choose on the time step (Figma M-BK-02): a round photo (or initial), the name, a ring when chosen. */
function Pro({
  name,
  photo,
  anyone,
  selected,
  onPress,
}: {
  name: string;
  photo?: string;
  /** "Anyone": the group glyph; a professional without a photo shows the first letter of the name. */
  anyone?: boolean;
  selected: boolean;
  onPress: () => void;
}) {
  const { colors } = useApp();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={name}
      onPress={() => {
        selectionFeedback();
        onPress();
      }}
      style={{ width: 72, alignItems: "center", gap: space[2] }}
    >
      <View
        style={{
          width: 64,
          height: 64,
          borderRadius: radius.full,
          alignItems: "center",
          justifyContent: "center",
          borderWidth: selected ? 2 : 0,
          borderColor: colors.primary,
          backgroundColor: colors.surface,
          overflow: "hidden",
        }}
      >
        {photo ? (
          <Image
            source={{ uri: photo }}
            style={{ width: "100%", height: "100%" }}
            accessible={false}
          />
        ) : anyone ? (
          <Icon name="users" size="lg" tone="textMuted" />
        ) : (
          <Text role="title2" tone="muted">
            {[...name][0]}
          </Text>
        )}
      </View>
      <Text role={selected ? "labelStrong" : "label"} lines={1} style={{ textAlign: "center" }}>
        {name}
      </Text>
    </Pressable>
  );
}
