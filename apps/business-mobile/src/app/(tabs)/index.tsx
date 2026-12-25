import { defaultDisplayPreferences, formatDualDate } from "@beavent/calendar";
import {
  Banner,
  Button,
  EmptyState,
  Screen,
  ScreenTitle,
  Section,
  SignInPanel,
  Skeleton,
  Text,
  openWeb,
  useApp,
  webUrl,
} from "@beavent/native";
import { layout, radius, space } from "@beavent/ui";
import { calendarLanguage, todayIn } from "@beavent/venue";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { Linking, Pressable, Share, View } from "react-native";

import { useVisibleTabs } from "@/access/provider";
import { ProblemState } from "@/components/problem-state";
import { useClockText, useRange, useServiceName, type Visit } from "@/components/visit";
import { VisitRow, peopleOf, staffNames } from "@/components/visit-row";
import { useCalendar } from "@/hooks/use-calendar";
import { InboxBell } from "@/components/inbox-bell";
import { PlaceChips } from "@/components/place-chips";
import { useWorkspace } from "@/hooks/use-workspace";
import { groupDay, minutesUntil, summarise } from "@/logic/today";

/**
 * Today (BZ1): the business and place, today's date with Walk-in, the day in one line (visits, still to come, waiting
 * for an answer), the next visit with its one next step, the rest of the day and what is already over. The front desk
 * sees everyone, a professional only their own (the calendar API decides by role). Refreshes whenever the tab comes
 * into view and every 15 seconds; a failed refresh keeps what was shown and says so.
 */
export default function TodayScreen() {
  const { tabs, known } = useVisibleTabs();
  // A person who works only at the door is sent to Check-in by the tab bar; nothing of the business shows meanwhile.
  if (known && !tabs.includes("index")) return null;
  return <TodayContent />;
}

function TodayContent() {
  const { t, language } = useApp();
  const router = useRouter();
  const [attempt, setAttempt] = useState(0);
  const workspace = useWorkspace(attempt);
  const zone = workspace.state === "ready" ? workspace.location.timezone : "Africa/Addis_Ababa";
  const today = todayIn(zone);
  const calendar = useCalendar(workspace, today);
  const clockText = useClockText(zone);

  // The minutes to the next visit move on their own; the data is refreshed by the calendar hook.
  const [now, setNow] = useState(() => Date.now());
  useFocusEffect(
    useCallback(() => {
      setNow(Date.now());
      const timer = setInterval(() => setNow(Date.now()), 30_000);
      return () => clearInterval(timer);
    }, []),
  );

  const [y, m, d] = today.split("-").map(Number) as [number, number, number];
  const title = formatDualDate(
    { year: y, month: m, day: d },
    defaultDisplayPreferences(calendarLanguage(language), zone),
    { weekday: true },
  );

  const data = calendar.data;
  const groups = data ? groupDay(data.appointments, now) : null;
  const empty = data !== null && data.appointments.length === 0;
  const retry = () => {
    setAttempt((n) => n + 1);
    calendar.reload();
  };
  const walkIn = () => router.push("/walk-in");
  const open = (visit: Visit) => router.push(`/visit/${visit.id}?date=${today}`);
  const seeCalendar = {
    label: t("mobile.today.seeCalendar"),
    onPress: () => router.push("/calendar"),
  };

  const loading =
    workspace.state === "loading" ||
    (workspace.state === "ready" && data === null && calendar.problem === null);

  return (
    <Screen inTabs>
      <View style={{ gap: space[1] }}>
        {workspace.state === "ready" ? (
          <Text role="caption" tone="muted">
            {t("mobile.today.business", {
              business: workspace.orgName,
              location: workspace.location.name,
            })}
          </Text>
        ) : null}
        <View
          style={{
            flexDirection: "row",
            alignItems: "flex-start",
            justifyContent: "space-between",
            gap: space[3],
          }}
        >
          <View style={{ flex: 1, gap: space[1] }}>
            <ScreenTitle>{t("nav.today")}</ScreenTitle>
            <Text role="bodyMedium" tone="muted" numeric>
              {[title.primary, title.secondary].filter(Boolean).join(" · ")}
            </Text>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: space[3] }}>
            {workspace.state === "ready" && (data || calendar.problem === "forbidden") ? (
              <Button
                size="sm"
                variant="secondary"
                label={t("mobile.today.walkIn")}
                onPress={walkIn}
              />
            ) : null}
            {workspace.state === "ready" ? <InboxBell /> : null}
          </View>
        </View>
        {!empty && data ? <DaySummary visits={data.appointments} now={now} /> : null}
      </View>
      <PlaceChips workspace={workspace} />

      {workspace.state === "signed-out" ? (
        <View style={{ gap: space[4] }}>
          <Text role="body" tone="muted">
            {t("mobile.business.signInHint")}
          </Text>
          <SignInPanel />
        </View>
      ) : workspace.state === "no-businesses" ? (
        <EmptyState
          title={t("mobile.schedule.noBusinesses")}
          action={{
            label: t("business.createOnWeb"),
            variant: "primary",
            onPress: () => void openWeb("/business/onboarding"),
          }}
        />
      ) : loading ? (
        <TodaySkeleton />
      ) : workspace.state === "error" ||
        (data === null && (calendar.problem === "error" || calendar.problem === "offline")) ? (
        <ProblemState
          title={t("mobile.today.errorTitle")}
          body={calendar.problem === "offline" ? t("error.offline") : t("mobile.today.errorBody")}
          retryLabel={t("action.retry")}
          onRetry={retry}
        />
      ) : calendar.problem === "forbidden" ? (
        <Banner tone="info">{t("mobile.today.noCalendar")}</Banner>
      ) : workspace.state === "ready" && data && groups ? (
        empty ? (
          <View style={{ gap: space[3] }}>
            <EmptyState
              icon="calendarDays"
              title={t("mobile.today.emptyTitle")}
              body={t("mobile.today.emptyBody")}
              action={{
                label: t("mobile.today.share"),
                variant: "primary",
                onPress: () =>
                  void Share.share({
                    message: t("mobile.today.shareMessage", {
                      name: workspace.orgName,
                      link: webUrl(`/b/${workspace.orgSlug}/${workspace.location.slug}`),
                    }),
                  }),
              }}
            />
            <Button
              block
              variant="secondary"
              label={t("mobile.today.addWalkIn")}
              onPress={walkIn}
            />
          </View>
        ) : (
          <>
            {calendar.problem && calendar.at !== null ? (
              <Banner tone="warning">
                {t("mobile.today.stale", { time: clockText(calendar.at) })}
              </Banner>
            ) : null}
            {groups.next ? (
              <NextUp
                orgId={workspace.orgId}
                visit={groups.next}
                staff={staffNames(data.staff)}
                zone={zone}
                now={now}
                onOpen={() => open(groups.next!)}
                onChanged={calendar.reload}
              />
            ) : null}
            {groups.later.length > 0 ? (
              <Section title={t("mobile.today.later")} action={seeCalendar}>
                <View>
                  {groups.later.map((visit, index) => (
                    <VisitRow
                      key={visit.id}
                      first={index === 0}
                      visit={visit}
                      staff={staffNames(data.staff)}
                      zone={zone}
                      onPress={() => open(visit)}
                    />
                  ))}
                </View>
              </Section>
            ) : null}
            {groups.earlier.length > 0 ? (
              <Section
                title={t("mobile.today.earlier")}
                {...(groups.later.length === 0 ? { action: seeCalendar } : {})}
              >
                <View>
                  {groups.earlier.map((visit, index) => (
                    <VisitRow
                      key={visit.id}
                      first={index === 0}
                      visit={visit}
                      staff={staffNames(data.staff)}
                      zone={zone}
                      onPress={() => open(visit)}
                    />
                  ))}
                </View>
              </Section>
            ) : null}
          </>
        )
      ) : null}
    </Screen>
  );
}

/** The day in one line: how many visits, how many are still to come, how many wait for an answer. */
function DaySummary({ visits, now }: { visits: Visit[]; now: number }) {
  const { t } = useApp();
  const s = summarise(visits, now);
  return (
    <Text role="bodyMedium" tone="muted" numeric style={{ marginTop: space[2] }}>
      {[
        t("mobile.today.summary.visits", { count: s.visits }),
        t("mobile.today.summary.toCome", { count: s.stillToCome }),
        s.waiting > 0 ? t("mobile.today.summary.waiting", { count: s.waiting }) : null,
      ]
        .filter(Boolean)
        .join(" · ")}
    </Text>
  );
}

/**
 * The next visit and the one thing to do with it: answer a request, mark the client arrived, or check them out; a call
 * button when the role may see the phone number. Opens the visit for everything else.
 */
function NextUp({
  orgId,
  visit,
  staff,
  zone,
  now,
  onOpen,
  onChanged,
}: {
  orgId: string;
  visit: Visit;
  staff: Map<string, string>;
  zone: string;
  now: number;
  onOpen: () => void;
  onChanged: () => void;
}) {
  const { api, t, colors } = useApp();
  const router = useRouter();
  const range = useRange(zone);
  const nameOf = useServiceName();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const time = range(visit.start, visit.end);
  const minutes = minutesUntil(visit.start, now);
  const underWay = visit.status === "ARRIVED" || visit.status === "IN_PROGRESS";
  const when = underWay
    ? t(`status.${visit.status}`)
    : minutes === 0
      ? t("mobile.today.startsNow")
      : minutes < 120
        ? t("mobile.today.inMinutes", { count: minutes })
        : null;
  const person = peopleOf(visit, staff);

  const arrived = async () => {
    setBusy(true);
    setFailed(false);
    const { data } = await api.POST("/v1/orgs/{orgId}/appointments/{appointmentId}/status", {
      params: { path: { orgId, appointmentId: visit.id } },
      body: { status: "ARRIVED" },
    });
    setBusy(false);
    if (data) onChanged();
    else setFailed(true);
  };

  return (
    <View
      style={{
        gap: space[3],
        padding: space[4],
        borderRadius: radius.lg,
        backgroundColor: colors.surface,
      }}
    >
      <Text role="label" tone="primary" numeric>
        {[t("mobile.today.next"), when].filter(Boolean).join(" · ")}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={visit.customer.name}
        onPress={onOpen}
        style={{ gap: space[1] }}
      >
        <Text role="title1">{visit.customer.name}</Text>
        <Text role="body" numeric>
          {[time.primary, time.secondary].filter(Boolean).join(" · ")}
        </Text>
        <Text role="bodySmall" tone="muted">
          {[
            visit.items.map(nameOf).join(", "),
            person ? t("mobile.today.withStaff", { name: person }) : "",
          ]
            .filter(Boolean)
            .join(" · ")}
        </Text>
      </Pressable>
      {failed ? <Banner tone="danger">{t("booking.error")}</Banner> : null}
      <View style={{ flexDirection: "row", gap: space[3] }}>
        <View style={{ flex: 1 }}>
          {visit.status === "REQUESTED" ? (
            <Button block label={t("mobile.today.review")} onPress={onOpen} />
          ) : visit.status === "CONFIRMED" ? (
            <Button block loading={busy} label={t("portal.calendar.arrived")} onPress={arrived} />
          ) : (
            <Button
              block
              label={t("counter.checkout.link")}
              onPress={() => router.push(`/checkout/${visit.id}`)}
            />
          )}
        </View>
        {visit.customer.phone ? (
          <View style={{ flex: 1 }}>
            <Button
              block
              variant="secondary"
              label={t("mobile.client.call")}
              accessibilityLabel={`${t("venue.call")} ${visit.customer.name}`}
              onPress={() => Linking.openURL(`tel:${visit.customer.phone}`)}
            />
          </View>
        ) : null}
      </View>
    </View>
  );
}

/** Today while it loads (BST1): the shape of the final screen — the day line, the next visit, two rows. */
function TodaySkeleton() {
  return (
    <View accessibilityLabel="…" accessibilityRole="progressbar" style={{ gap: layout.sectionGap }}>
      <Skeleton width="55%" height={18} />
      <View style={{ gap: space[2] }}>
        <Skeleton width="30%" height={14} />
        <Skeleton width="65%" height={24} />
        <Skeleton width="45%" height={16} />
        <View style={{ flexDirection: "row", gap: space[3], marginTop: space[1] }}>
          <Skeleton width="48%" height={48} rounded="lg" />
          <Skeleton width="48%" height={48} rounded="lg" />
        </View>
      </View>
      {[0, 1].map((i) => (
        <View key={i} style={{ flexDirection: "row", gap: space[4] }}>
          <Skeleton width={96} height={40} />
          <View style={{ flex: 1, gap: space[2] }}>
            <Skeleton width="70%" height={18} />
            <Skeleton width="45%" height={14} />
          </View>
        </View>
      ))}
    </View>
  );
}
