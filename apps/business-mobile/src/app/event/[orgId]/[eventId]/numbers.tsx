import type { Schemas } from "@beavent/api-client";
import { localized } from "@beavent/i18n";
import {
  Banner,
  Button,
  Divider,
  EmptyState,
  Screen,
  Section,
  SkeletonRows,
  Text,
  useApp,
} from "@beavent/native";
import { space } from "@beavent/ui";
import { price } from "@beavent/venue";
import { Stack, useLocalSearchParams } from "expo-router";
import { useCallback } from "react";
import { View } from "react-native";

import { Line } from "@/components/line";
import { useLoaded } from "@/hooks/use-loaded";
import { whenOf } from "@/lib/when";

type Sales = Schemas["SalesReport"];

/**
 * How the event is selling (plan 6.6): the money first (paid, given back, what was kept after fees), then each date with
 * its ticket types: sold of the quantity, left, waiting for payment, kept back, taken back, and who came in. Read only.
 */
export default function SalesNumbersScreen() {
  const { orgId, eventId } = useLocalSearchParams<{ orgId: string; eventId: string }>();
  const { api, t, language, display } = useApp();

  const [state, reload] = useLoaded(
    useCallback(async (): Promise<Sales | "error" | "forbidden" | null> => {
      try {
        const { data, response } = await api.GET("/v1/orgs/{orgId}/events/{eventId}/sales", {
          params: { path: { orgId, eventId } },
        });
        return data ?? (response.status === 403 ? "forbidden" : "error");
      } catch {
        return "error";
      }
    }, [api, orgId, eventId]),
  );

  const title = <Stack.Screen options={{ title: t("events.ops.step.sales") }} />;
  if (state === null)
    return (
      <Screen edges={[]}>
        {title}
        <SkeletonRows count={6} />
      </Screen>
    );
  if (state === "forbidden")
    return (
      <Screen edges={[]}>
        {title}
        <Banner tone="warning">{t("events.app.numbers.forbidden")}</Banner>
      </Screen>
    );
  if (state === "error")
    return (
      <Screen edges={[]}>
        {title}
        <Banner tone="danger">{t("events.app.numbers.error")}</Banner>
        <Button block variant="secondary" label={t("action.retry")} onPress={reload} />
      </Screen>
    );

  const sales = state;
  if (sales.ticketsSold === 0 && sales.money.grossMinor === 0 && sales.orders === 0)
    return (
      <Screen edges={[]}>
        {title}
        <EmptyState
          title={t("events.ops.sales.empty.title")}
          body={t("events.ops.sales.empty.body")}
        />
      </Screen>
    );

  const money = (minor: number) => price(minor, sales.currency, language);
  const m = sales.money;
  const left = (n: number | undefined) =>
    n === undefined ? t("events.ops.sales.noLimit") : String(n);
  return (
    <Screen edges={[]}>
      {title}
      <View style={{ gap: space[1] }}>
        <Text role="title1" numeric>
          {money(m.netMinor)}
        </Text>
        <Text role="label" tone="muted">
          {t("events.ops.sales.net")}
        </Text>
        <Text role="body" numeric>
          {t("events.ops.sales.summary", {
            sold: sales.ticketsSold,
            orders: sales.orders,
            inside: sales.checkedIn,
          })}
        </Text>
      </View>

      <Section title={t("events.ops.sales.money")}>
        <View>
          <Line label={t("events.ops.sales.gross")} value={money(m.grossMinor)} />
          <Line label={t("events.ops.sales.refunded")} value={money(m.refundedMinor)} />
          <Line label={t("events.ops.sales.tax")} value={money(m.taxMinor)} />
          {m.buyerFeesMinor > 0 ? (
            <Line label={t("events.ops.sales.buyerFees")} value={money(m.buyerFeesMinor)} />
          ) : null}
          {m.sellerFeesMinor > 0 ? (
            <Line label={t("events.ops.sales.sellerFees")} value={money(m.sellerFeesMinor)} />
          ) : null}
          <Line strong label={t("events.ops.sales.net")} value={money(m.netMinor)} />
          <Divider inset={0} />
        </View>
        <Text role="caption" tone="muted">
          {t("events.ops.sales.note")}
        </Text>
      </Section>

      {sales.dates.map((d) => {
        const when = whenOf(d.startsAt, display, d.timezone);
        return (
          <Section
            key={d.occurrenceId}
            title={`${when.line}${d.slotLabel ? ` · ${d.slotLabel}` : ""}`}
          >
            <Text role="label" tone="muted" numeric>
              {[
                `${t("events.ops.sales.sold")}: ${d.sold}`,
                `${t("events.ops.sales.left")}: ${left(d.remaining)}`,
                `${t("events.ops.sales.inside")}: ${d.checkedIn}`,
                d.status === "CANCELLED" ? t("portal.events.status.CANCELLED") : "",
              ]
                .filter(Boolean)
                .join(" · ")}
            </Text>
            <View>
              {d.types.map((x) => (
                <Line
                  key={x.ticketTypeId}
                  label={localized(x.name, language)}
                  caption={[
                    `${t("events.ops.sales.sold")}: ${x.sold}${x.quantity === undefined ? "" : ` / ${x.quantity}`}`,
                    `${t("events.ops.sales.left")}: ${left(x.remaining)}`,
                    x.reserved > 0 ? `${t("events.ops.sales.reserved")}: ${x.reserved}` : "",
                    x.held > 0 ? `${t("events.ops.sales.held")}: ${x.held}` : "",
                    x.takenBack > 0 ? `${t("events.ops.sales.takenBack")}: ${x.takenBack}` : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  value={money(x.grossMinor)}
                />
              ))}
              <Divider inset={0} />
            </View>
          </Section>
        );
      })}
    </Screen>
  );
}
