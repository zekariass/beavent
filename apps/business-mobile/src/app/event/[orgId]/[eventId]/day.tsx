import { Banner, Button, EmptyState, Screen, SkeletonRows, Text, useApp } from "@beavent/native";
import { space } from "@beavent/ui";
import { price } from "@beavent/venue";
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";

import { Row, Rows } from "@/components/rows";
import { whenOf } from "@/lib/when";
import type { Schemas } from "@beavent/api-client";

type SaleRow = Schemas["BoxOfficeSaleRow"];
type State =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "forbidden" }
  | { kind: "ready"; rows: SaleRow[] };

/**
 * The day's sales of the box office (plan 7.5): what was sold on this date, newest first, one row each with the total and
 * what was given back; a row opens the sale (tickets, receipt, refund). Refreshes whenever the screen comes into view.
 */
export default function DaySalesScreen() {
  const { orgId, eventId, d } = useLocalSearchParams<{
    orgId: string;
    eventId: string;
    d?: string;
  }>();
  const { api, t, language, display } = useApp();
  const router = useRouter();
  const [state, setState] = useState<State>({ kind: "loading" });

  const load = useCallback(async () => {
    try {
      const { data, response } = await api.GET(
        "/v1/orgs/{orgId}/events/{eventId}/box-office/sales",
        { params: { path: { orgId, eventId }, query: d ? { occurrenceId: d } : {} } },
      );
      setState(
        data
          ? { kind: "ready", rows: data.items }
          : { kind: response.status === 403 ? "forbidden" : "error" },
      );
    } catch {
      setState({ kind: "error" });
    }
  }, [api, orgId, eventId, d]);
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const title = <Stack.Screen options={{ title: t("door.day.title") }} />;
  if (state.kind === "loading")
    return (
      <Screen edges={[]}>
        {title}
        <SkeletonRows count={5} />
      </Screen>
    );
  if (state.kind === "forbidden")
    return (
      <Screen edges={[]}>
        {title}
        <Banner tone="warning">{t("door.day.forbidden")}</Banner>
      </Screen>
    );
  if (state.kind === "error")
    return (
      <Screen edges={[]}>
        {title}
        <Banner tone="danger">{t("door.day.error")}</Banner>
        <Button
          block
          variant="secondary"
          label={t("action.retry")}
          onPress={() => {
            setState({ kind: "loading" });
            void load();
          }}
        />
      </Screen>
    );

  const rows = state.rows;
  if (rows.length === 0)
    return (
      <Screen edges={[]}>
        {title}
        <EmptyState title={t("door.day.empty.title")} body={t("door.day.empty.body")} />
      </Screen>
    );
  const currency = rows[0]?.currency ?? "ETB";
  const money = (minor: number, c = currency) => price(minor, c, language);
  const kept = rows.reduce((sum, r) => sum + r.totalMinor - r.refundedMinor, 0);

  return (
    <Screen edges={[]}>
      {title}
      <View style={{ gap: space[1] }} accessibilityLiveRegion="polite">
        <Text role="title1" numeric>
          {money(kept)}
        </Text>
        <Text role="bodySmall" tone="muted" numeric>
          {t("door.day.summary", { count: rows.length })}
        </Text>
      </View>
      <Rows>
        {rows.map((r) => {
          const when = whenOf(r.soldAt, display, r.timezone);
          const given = r.refundedMinor > 0;
          return (
            <Row
              key={r.orderId}
              titleRole="bodyStrong"
              title={r.buyerName ? `${r.orderNumber} · ${r.buyerName}` : r.orderNumber}
              subtitle={[
                when.time.primary,
                t("door.day.tickets", { valid: r.ticketsValid, count: r.tickets }),
                given ? t("door.day.refunded", { amount: money(r.refundedMinor, r.currency) }) : "",
              ]
                .filter(Boolean)
                .join(" · ")}
              trailing={money(r.totalMinor, r.currency)}
              trailingTone="strong"
              chevron
              onPress={() =>
                router.push(`/event/${orgId}/${eventId}/sale/${r.orderId}${d ? `?d=${d}` : ""}`)
              }
            />
          );
        })}
      </Rows>
    </Screen>
  );
}
