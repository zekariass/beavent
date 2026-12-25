import type { Schemas } from "@beavent/api-client";
import {
  Banner,
  Button,
  Screen,
  ScreenScroll,
  SkeletonRows,
  Text,
  useApp,
  ActionBar,
  IconCircle,
  Row,
  Rows,
} from "@beavent/native";
import { space } from "@beavent/ui";
import { price, todayIn } from "@beavent/venue";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Linking, View } from "react-native";

import { ProblemState } from "@/components/problem-state";
import { useRange, useServiceName, useVisitActions, type Visit } from "@/components/visit";
import { useWorkspace } from "@/hooks/use-workspace";

/** One visit for the team (B-1 detail): who, what, with whom, the note, and the next steps. */
export default function VisitScreen() {
  const { id, date } = useLocalSearchParams<{ id: string; date?: string }>();
  const { api, t } = useApp();
  const workspace = useWorkspace();
  const [attempt, setAttempt] = useState(0);
  const [found, setFound] = useState<
    { visit: Visit; staff: Schemas["CalendarColumn"][]; zone: string } | null | "missing" | "error"
  >(null);

  useEffect(() => {
    if (workspace.state !== "ready") return;
    let cancelled = false;
    // The visit is in the calendar of its day at its place: the chosen place first, then the business's other places
    // (a message about a visit names the day, not the place). A link without a day opens today's.
    const from = date ?? todayIn(workspace.location.timezone);
    const places = [
      workspace.location,
      ...workspace.locations.filter((l) => l.id !== workspace.location.id),
    ];
    void (async () => {
      let unreachable = false;
      for (const place of places) {
        const { data } = await api
          .GET("/v1/orgs/{orgId}/calendar", {
            params: { path: { orgId: workspace.orgId }, query: { locationId: place.id, from } },
          })
          .catch(() => ({ data: undefined }));
        if (cancelled) return;
        if (!data) unreachable = true;
        const visit = data?.appointments.find((a) => a.id === id);
        if (visit && data) return setFound({ visit, staff: data.staff, zone: place.timezone });
      }
      if (!cancelled) setFound(unreachable ? "error" : "missing");
    })();
    return () => {
      cancelled = true;
    };
  }, [api, workspace, id, date, attempt]);

  if (found === "missing" || found === "error")
    return (
      <Screen edges={[]}>
        <Stack.Screen options={{ title: t("mobile.visit.title") }} />
        <ProblemState
          title={t("error.generic")}
          body={
            found === "missing" ? t("business-app-gaps.visit.gone") : t("mobile.today.errorBody")
          }
          retryLabel={t("action.retry")}
          onRetry={() => {
            setFound(null);
            setAttempt((n) => n + 1);
          }}
        />
      </Screen>
    );
  if (!found || workspace.state !== "ready")
    return (
      <Screen edges={[]}>
        <Stack.Screen options={{ title: t("mobile.visit.title") }} />
        <SkeletonRows count={4} />
      </Screen>
    );
  return (
    <VisitDetail
      orgId={workspace.orgId}
      zone={found.zone}
      visit={found.visit}
      staff={found.staff}
      onChanged={() => setAttempt((n) => n + 1)}
    />
  );
}

function VisitDetail({
  orgId,
  zone,
  visit,
  staff,
  onChanged,
}: {
  orgId: string;
  zone: string;
  visit: Visit;
  staff: Schemas["CalendarColumn"][];
  onChanged: () => void;
}) {
  const { t, language } = useApp();
  const router = useRouter();
  const range = useRange(zone);
  const nameOf = useServiceName();
  const next = useVisitActions({ orgId, visit, onChanged });
  const time = range(visit.start, visit.end);
  const nameOfStaff = (staffId?: string | null) =>
    staff.find((s) => s.staffId === staffId)?.name ?? "";

  return (
    <Screen edges={[]} scroll={false}>
      <Stack.Screen options={{ title: t("mobile.visit.title") }} />
      <ScreenScroll top>
        <View style={{ gap: space[1] }}>
          <Text
            role="label"
            tone={
              visit.status === "REQUESTED"
                ? "warning"
                : visit.status === "CONFIRMED" || visit.status === "COMPLETED"
                  ? "success"
                  : "muted"
            }
          >
            {t(`status.${visit.status}`)}
          </Text>
          <Text role="headline" accessibilityRole="header">
            {visit.customer.name}
          </Text>
          <Text role="bodySmall" tone="muted" numeric>
            {[time.primary, time.secondary, visit.reference].filter(Boolean).join(" · ")}
          </Text>
        </View>
        {visit.status === "REQUESTED" ? (
          <Banner tone="info">{t("portal.calendar.requestWaiting")}</Banner>
        ) : null}
        {visit.customer.alerts.length > 0 ? (
          <Banner tone="warning">
            {visit.customer.alerts
              .map((a) => `${t(`portal.clients.note.${a.kind}`)}: ${a.body}`)
              .join("\n")}
          </Banner>
        ) : null}
        {next.error ? <Banner tone="danger">{next.error}</Banner> : null}
        <Rows>
          {visit.items.map((item) => (
            <Row
              key={item.id}
              title={nameOf(item)}
              subtitle={[
                range(item.start, item.end).primary,
                nameOfStaff(item.staffId)
                  ? t("mobile.today.withStaff", { name: nameOfStaff(item.staffId) })
                  : "",
              ]
                .filter(Boolean)
                .join(" · ")}
            />
          ))}
          {visit.payment ? (
            <Row
              title={
                visit.payment.state === "PAID"
                  ? t("portal.calendar.depositPaid", {
                      paid: price(visit.payment.paidMinor, visit.payment.currency, language),
                      venue: price(visit.payment.atVenueMinor, visit.payment.currency, language),
                    })
                  : visit.payment.state === "AWAITING_PAYMENT"
                    ? t("portal.calendar.depositAwaiting", {
                        amount: price(visit.payment.dueNowMinor, visit.payment.currency, language),
                        time: visit.payment.expiresAt ? range(visit.payment.expiresAt).primary : "",
                      })
                    : t("portal.calendar.depositExpired")
              }
            />
          ) : null}
          {visit.forms.map((f) => (
            <Row
              key={f.formId}
              title={t(f.done ? "portal.calendar.formDone" : "portal.calendar.formMissing", {
                name: f.title[language] ?? f.title.en ?? Object.values(f.title)[0] ?? "",
              })}
            />
          ))}
          {visit.customer.phone ? (
            <Row
              leading={<IconCircle icon="phone" />}
              title={visit.customer.phone}
              subtitle={t("mobile.client.call")}
              chevron
              accessibilityLabel={`${t("venue.call")} ${visit.customer.phone}`}
              onPress={() => Linking.openURL(`tel:${visit.customer.phone}`)}
            />
          ) : null}
          {visit.note ? (
            <Row title={t("portal.calendar.note")} subtitle={`\u201C${visit.note}\u201D`} />
          ) : null}
          <Row
            title={t("portal.clients.open")}
            chevron
            onPress={() => router.push(`/client/${visit.customer.id}`)}
          />
        </Rows>
        {next.more.length > 0 ? (
          <View style={{ gap: space[1], alignItems: "flex-start" }}>
            {next.more.map((a) => (
              <Button
                key={a.label}
                variant={
                  a.label === t("portal.calendar.noShow") ? "destructiveTertiary" : "tertiary"
                }
                label={a.label}
                flush
                loading={a.loading ?? false}
                disabled={a.disabled ?? false}
                onPress={a.onPress}
              />
            ))}
          </View>
        ) : null}
      </ScreenScroll>
      {next.bar ? <ActionBar {...next.bar} /> : null}
    </Screen>
  );
}
