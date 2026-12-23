import type { Schemas } from "@beavent/api-client";
import {
  Banner,
  Button,
  Chip,
  Divider,
  EmptyState,
  Icon,
  ListRow,
  OptionRow,
  Screen,
  Section,
  SignInPanel,
  SkeletonRows,
  StickyActionBar,
  Text,
  useApp,
} from "@beavent/native";
import { formatDuration } from "@beavent/i18n";
import { radius, space } from "@beavent/ui";
import { pick, price, todayIn, waitlistWhen, type Venue } from "@beavent/venue";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { DayStrip } from "@/components/time-picker";

const PARTS = ["MORNING", "AFTERNOON", "EVENING"] as const;
const PART_LABEL = {
  MORNING: "booking.time.morning",
  AFTERNOON: "booking.time.afternoon",
  EVENING: "booking.time.evening",
} as const;

/**
 * Join the waitlist (S-15) in the app: service, professional, up to seven days in the next two weeks, times of day.
 * Signing in happens here when needed (DD10). `?variant=`, `?staff=`, `?day=` come from the booking flow.
 */
export default function WaitlistJoinScreen() {
  const params = useLocalSearchParams<{
    business: string;
    location: string;
    variant?: string;
    staff?: string;
    day?: string;
  }>();
  const { api, t } = useApp();
  const [venue, setVenue] = useState<Venue | null | "error" | "offline">(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    api
      .GET("/v1/public/venues/{businessSlug}/{locationSlug}", {
        params: { path: { businessSlug: params.business!, locationSlug: params.location! } },
      })
      .then(({ data }) => !cancelled && setVenue(data ?? "error"))
      .catch(() => !cancelled && setVenue("offline"));
    return () => {
      cancelled = true;
    };
  }, [api, params.business, params.location, attempt]);
  if (venue && venue !== "error" && venue !== "offline")
    return (
      <>
        <Stack.Screen options={{ title: t("waitlist.join") }} />
        <Join
          venue={venue}
          preselect={{ variantId: params.variant, staffId: params.staff, day: params.day }}
        />
      </>
    );
  return (
    <Screen edges={[]}>
      <Stack.Screen options={{ title: t("waitlist.join") }} />
      {venue === "error" || venue === "offline" ? (
        <EmptyState
          title={t("venue.error")}
          body={venue === "offline" ? t("error.offline") : undefined}
          action={{
            label: t("action.retry"),
            onPress: () => {
              setVenue(null);
              setAttempt((n) => n + 1);
            },
          }}
        />
      ) : (
        <SkeletonRows count={5} />
      )}
    </Screen>
  );
}

function Join({
  venue,
  preselect,
}: {
  venue: Venue;
  preselect: { variantId?: string; staffId?: string; day?: string };
}) {
  const { api, t, language, signedIn, colors } = useApp();
  const router = useRouter();
  const options = venue.groups
    .flatMap((g) => g.services)
    .flatMap((s) =>
      s.variants.map((v) => ({
        serviceId: s.id,
        variantId: v.id,
        label: [pick(s.name, language), pick(v.name, language)].filter(Boolean).join(" · "),
        detail: `${formatDuration(v.durationMinutes, t)} · ${price(v.priceMinMinor, v.currency, language)}`,
      })),
    );
  const today = todayIn(venue.timezone);
  const [variantId, setVariantId] = useState(
    options.some((o) => o.variantId === preselect.variantId)
      ? preselect.variantId!
      : (options[0]?.variantId ?? ""),
  );
  const serviceId = options.find((o) => o.variantId === variantId)?.serviceId;
  const pros = venue.team.filter((p) => serviceId && p.serviceIds.includes(serviceId));
  const [staffId, setStaffId] = useState<string | null>(
    preselect.staffId && pros.some((p) => p.id === preselect.staffId) ? preselect.staffId : null,
  );
  const [days, setDays] = useState<Set<string>>(
    () => new Set(preselect.day && preselect.day >= today ? [preselect.day] : []),
  );
  const [parts, setParts] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const toggle = (set: Set<string>, value: string, max: number) => {
    const next = new Set(set);
    if (next.has(value)) next.delete(value);
    else if (next.size < max) next.add(value);
    return next;
  };

  if (done)
    return (
      <Screen edges={[]}>
        <View style={{ gap: space[4] }}>
          <View
            style={{
              width: 64,
              height: 64,
              borderRadius: radius.full,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: colors.primarySubtle,
            }}
          >
            <Icon name="bell" size="lg" tone="primary" />
          </View>
          <Text role="headline" accessibilityRole="header" accessibilityLiveRegion="polite">
            {t("waitlist.joinedTitle")}
          </Text>
          <View style={{ gap: space[1] }}>
            <Text role="bodyStrong">{options.find((o) => o.variantId === variantId)?.label}</Text>
            <Text role="caption" tone="muted">
              {[venue.businessName, pros.find((p) => p.id === staffId)?.displayName]
                .filter(Boolean)
                .join(" · ")}
            </Text>
            <Text role="caption" tone="muted">
              {waitlistWhen(
                [...days].sort(),
                PARTS.filter((p) => parts.has(p)),
                language,
                t,
              )}
            </Text>
          </View>
          <Text role="body" tone="muted">
            {t("waitlist.joined")}
          </Text>
          <Button
            block
            label={t("waitlist.view")}
            onPress={() => router.replace(`/waitlist/${done}`)}
          />
          <Button
            block
            variant="secondary"
            label={t("booking.done.viewBookings")}
            onPress={() => router.replace("/bookings")}
          />
        </View>
      </Screen>
    );

  async function join() {
    if (days.size === 0 || parts.size === 0) {
      setError(t("waitlist.choose"));
      return;
    }
    setBusy(true);
    setError(null);
    const body: Schemas["WaitlistJoin"] = {
      locationId: venue.locationId,
      variantId,
      staffId,
      days: [...days].sort(),
      parts: PARTS.filter((p) => parts.has(p)),
    };
    const { data, error: problem } = await api.POST("/v1/me/waitlist", { body }).catch(() => ({
      data: undefined,
      error: { detail: t("error.offline") },
    }));
    setBusy(false);
    if (data) setDone(data.id);
    else
      setError(
        problem && "detail" in problem && problem.detail ? problem.detail : t("booking.error"),
      );
  }

  if (options.length === 0)
    return (
      <Screen edges={[]}>
        <EmptyState title={t("waitlist.noServices")} />
      </Screen>
    );

  const chosen = options.find((o) => o.variantId === variantId);
  return (
    <View style={{ flex: 1 }}>
      <Screen edges={[]}>
        <View style={{ gap: space[2] }}>
          <Text role="title1" accessibilityRole="header">
            {t("waitlist.title")}
          </Text>
          <Text role="body" tone="muted">
            {t("waitlist.intro")}
          </Text>
        </View>
        <Section title={t("waitlist.service")}>
          <View style={{ marginHorizontal: -space[4] }}>
            {options.map((o, k) => (
              <View key={o.variantId}>
                {k > 0 && <Divider />}
                <OptionRow
                  title={o.label}
                  subtitle={o.detail}
                  selected={variantId === o.variantId}
                  onPress={() => {
                    setVariantId(o.variantId);
                    setStaffId(null);
                  }}
                />
              </View>
            ))}
          </View>
        </Section>
        {pros.length > 1 ? (
          <Section title={t("waitlist.pro")}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[2] }}>
              <Chip
                label={t("booking.pro.anyone")}
                selected={staffId == null}
                onPress={() => setStaffId(null)}
              />
              {pros.map((p) => (
                <Chip
                  key={p.id}
                  label={p.displayName}
                  selected={staffId === p.id}
                  onPress={() => setStaffId(p.id)}
                />
              ))}
            </View>
          </Section>
        ) : null}
        <Section title={t("waitlist.days")}>
          <Text role="caption" tone="muted">
            {t("waitlist.daysHint")}
          </Text>
          <DayStrip
            from={today}
            count={14}
            selected={days}
            withTimes={null}
            onSelect={(d) => setDays(toggle(days, d, 7))}
          />
        </Section>
        <Section title={t("waitlist.parts")}>
          <Text role="caption" tone="muted">
            {t("waitlist.partsHint")}
          </Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[2] }}>
            {PARTS.map((p) => (
              <Chip
                key={p}
                label={t(PART_LABEL[p])}
                selected={parts.has(p)}
                onPress={() => setParts(toggle(parts, p, 3))}
              />
            ))}
          </View>
        </Section>
        <Section title={t("waitlist.notify.title")}>
          <Text role="body" tone="muted">
            {t("waitlist.notify.body")}
          </Text>
          <View style={{ marginHorizontal: -space[4] }}>
            <ListRow
              title={t("waitlist.notify.settings")}
              chevron
              onPress={() => router.push("/notifications")}
            />
          </View>
        </Section>
        {error ? <Banner tone="danger">{error}</Banner> : null}
        {!signedIn ? (
          <View style={{ gap: space[3] }}>
            <Text role="body">{t("waitlist.signIn")}</Text>
            <SignInPanel askName />
          </View>
        ) : null}
      </Screen>
      {signedIn ? (
        <StickyActionBar
          price={
            days.size > 0 && parts.size > 0
              ? t("waitlist.summary", { days: days.size, parts: parts.size })
              : undefined
          }
          summary={chosen?.label}
          label={t("waitlist.submit")}
          loading={busy}
          onPress={join}
        />
      ) : null}
    </View>
  );
}
