import { randomId } from "@beavent/api-client";
import type { Schemas } from "@beavent/api-client";
import type { MessageKey } from "@beavent/i18n";
import {
  Banner,
  Button,
  Chip,
  Screen,
  Section,
  SkeletonRows,
  StepUpSheet,
  Text,
  TextField,
  stepUpRequired,
  useApp,
} from "@beavent/native";
import { space } from "@beavent/ui";
import { price } from "@beavent/venue";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { View } from "react-native";

import { useLoaded } from "@/hooks/use-loaded";

const REASONS = ["CUSTOMER_REQUEST", "GOODWILL", "ORDER_ADJUSTMENT"] as const;
type Row = Schemas["BoxOfficeSaleRow"];

/**
 * Giving back the cash of a box office sale (plan 7.5): all that is left of the sale (a part is not offered: the sale does
 * not list its order lines yet), why, and a note. The cash leaves the date's open drawer and the tickets stop working at
 * the door. A large amount asks for a fresh code (the same request, with the same key, is sent again after it).
 */
export default function BoxOfficeRefundScreen() {
  const { orgId, eventId, orderId, d } = useLocalSearchParams<{
    orgId: string;
    eventId: string;
    orderId: string;
    d?: string;
  }>();
  const { api, t, language } = useApp();
  const router = useRouter();
  const [reason, setReason] = useState<(typeof REASONS)[number]>("CUSTOMER_REQUEST");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsCode, setNeedsCode] = useState(false);
  const [done, setDone] = useState<Schemas["BoxOfficeRefunded"] | null>(null);
  // One key for this screen: pressing twice, or trying again after a lost answer, gives back nothing more.
  const key = useRef<string | null>(null);

  const [row, reload] = useLoaded(
    useCallback(async (): Promise<Row | "error" | "gone" | null> => {
      try {
        const base = { params: { path: { orgId, eventId, orderId } } };
        const sale = await api.GET(
          "/v1/orgs/{orgId}/events/{eventId}/box-office/sales/{orderId}",
          base,
        );
        if (!sale.data) return "error";
        const list = await api.GET("/v1/orgs/{orgId}/events/{eventId}/box-office/sales", {
          params: { path: { orgId, eventId }, query: { occurrenceId: sale.data.occurrenceId } },
        });
        return list.data?.items.find((r) => r.orderId === orderId) ?? "gone";
      } catch {
        return "error";
      }
    }, [api, orgId, eventId, orderId]),
  );

  const title = <Stack.Screen options={{ title: t("refund.title") }} />;
  if (row === null)
    return (
      <Screen edges={[]}>
        {title}
        <SkeletonRows count={4} />
      </Screen>
    );
  if (row === "error" || row === "gone")
    return (
      <Screen edges={[]}>
        {title}
        <Banner tone="danger">{t("door.sale.error")}</Banner>
        <Button block variant="secondary" label={t("action.retry")} onPress={reload} />
      </Screen>
    );

  const money = (minor: number) => price(minor, row.currency, language);
  const left = row.totalMinor - row.refundedMinor;

  if (done)
    return (
      <Screen edges={[]}>
        {title}
        <View style={{ gap: space[2] }} accessibilityLiveRegion="polite">
          <Text role="title1">{t("door.refund.done", { amount: money(done.cashBackMinor) })}</Text>
          <Text role="body">{t("door.refund.tickets", { count: done.ticketsTakenBack })}</Text>
        </View>
        <Button
          block
          label={t("door.refund.back")}
          onPress={() => router.replace(`/event/${orgId}/${eventId}/day${d ? `?d=${d}` : ""}`)}
        />
      </Screen>
    );

  async function give() {
    key.current ??= randomId();
    setBusy(true);
    setError(null);
    try {
      const {
        data,
        response,
        error: problem,
      } = await api.POST("/v1/orgs/{orgId}/events/{eventId}/box-office/sales/{orderId}/refunds", {
        params: { path: { orgId, eventId, orderId }, header: { "Idempotency-Key": key.current } },
        body: { reason, note: note.trim() },
      });
      if (data) setDone(data);
      else if (stepUpRequired(problem)) setNeedsCode(true);
      else
        setError(
          t(
            response.status === 409
              ? "door.refund.error.drawer"
              : response.status === 422
                ? "door.refund.error.cash"
                : response.status === 403
                  ? "door.refund.error.forbidden"
                  : "error.generic",
          ),
        );
    } catch {
      setError(t("error.offline"));
    }
    setBusy(false);
  }

  return (
    <Screen edges={[]}>
      {title}
      <Text role="body">{t("door.refund.body", { amount: money(left) })}</Text>
      <Section title={t("refund.reason")}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[2] }}>
          {REASONS.map((r) => (
            <Chip
              key={r}
              selected={reason === r}
              label={t(`refund.reason.${r}` as MessageKey)}
              onPress={() => setReason(r)}
            />
          ))}
        </View>
      </Section>
      <TextField
        label={t("refund.note")}
        value={note}
        onChangeText={setNote}
        maxLength={300}
        multiline
      />
      {error ? <Banner tone="danger">{error}</Banner> : null}
      <Button
        size="lg"
        block
        loading={busy}
        disabled={left <= 0 || note.trim().length < 3}
        label={t("door.refund.give", { amount: money(left) })}
        onPress={() => void give()}
      />
      <StepUpSheet
        visible={needsCode}
        why={t("refund.stepUp.why")}
        onClose={() => setNeedsCode(false)}
        onConfirmed={() => {
          setNeedsCode(false);
          void give();
        }}
      />
    </Screen>
  );
}
