import { randomId } from "@beavent/api-client";
import type { Schemas } from "@beavent/api-client";
import { localized, type MessageKey } from "@beavent/i18n";
import {
  Banner,
  Button,
  Chip,
  Divider,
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

import { Step } from "@/components/counter/product-picker";
import { useLoaded } from "@/hooks/use-loaded";

const REASONS = ["CUSTOMER_REQUEST", "GOODWILL", "ORDER_ADJUSTMENT"] as const;
type Sale = Schemas["BoxOfficeSold"];
type Line = NonNullable<Sale["lines"]>[number];

/**
 * Giving back the cash of a box office sale (plan 7.5, partial refund of 8 Dec 2026): the sale's ticket lines, each with
 * how many tickets can still be given back and a stepper (all of them to begin with: giving back everything is the
 * common case), why, and a note. The cash leaves the date's open drawer and the tickets given back stop working at the
 * door. A large amount asks for a fresh code (the same request, with the same key, is sent again after it). The key
 * stays with the same choice, so pressing twice or trying again after a lost answer gives back nothing more, and the
 * repeated answer is shown as the same result.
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
  const [picked, setPicked] = useState<Record<string, number>>({});
  const [reason, setReason] = useState<(typeof REASONS)[number]>("CUSTOMER_REQUEST");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsCode, setNeedsCode] = useState(false);
  const [done, setDone] = useState<Schemas["BoxOfficeRefunded"] | null>(null);
  // One key for the same request: a different choice is a different refund and gets its own key.
  const key = useRef<{ signature: string; id: string } | null>(null);

  const [sale, reload] = useLoaded(
    useCallback(async (): Promise<Sale | "error" | null> => {
      try {
        const { data } = await api.GET(
          "/v1/orgs/{orgId}/events/{eventId}/box-office/sales/{orderId}",
          { params: { path: { orgId, eventId, orderId } } },
        );
        return data ?? "error";
      } catch {
        return "error";
      }
    }, [api, orgId, eventId, orderId]),
  );

  const title = <Stack.Screen options={{ title: t("refund.title") }} />;
  if (sale === null)
    return (
      <Screen edges={[]}>
        {title}
        <SkeletonRows count={4} />
      </Screen>
    );
  if (sale === "error")
    return (
      <Screen edges={[]}>
        {title}
        <Banner tone="danger">{t("door.sale.error")}</Banner>
        <Button block variant="secondary" label={t("action.retry")} onPress={reload} />
      </Screen>
    );

  const money = (minor: number) => price(minor, sale.currency, language);
  const lines = sale.lines ?? [];
  const quantity = (line: Line) =>
    Math.min(picked[line.id] ?? line.refundableQuantity, line.refundableQuantity);
  const chosen = lines.filter((l) => quantity(l) > 0);
  // Everything that can be given back: the server's "all that is left" (no lines sent).
  const everything = lines.every((l) => quantity(l) === l.refundableQuantity);
  const left = lines.reduce((sum, l) => sum + l.refundableMinor, 0);
  const amount = lines.reduce(
    (sum, l) =>
      sum +
      (quantity(l) === l.refundableQuantity ? l.refundableMinor : quantity(l) * l.unitPriceMinor),
    0,
  );
  const count = chosen.reduce((sum, l) => sum + quantity(l), 0);

  if (done)
    return (
      <Screen edges={[]}>
        {title}
        <View style={{ gap: space[2] }} accessibilityLiveRegion="polite">
          <Text role="title1">{t("door.refund.done", { amount: money(done.cashBackMinor) })}</Text>
          <Text role="body">{t("door.refund.tickets", { count: done.ticketsTakenBack })}</Text>
          {done.repeated ? <Banner tone="info">{t("door.refund.repeated")}</Banner> : null}
        </View>
        <Button
          block
          label={t("door.refund.back")}
          onPress={() => router.replace(`/event/${orgId}/${eventId}/day${d ? `?d=${d}` : ""}`)}
        />
      </Screen>
    );

  async function give() {
    const body = {
      reason,
      note: note.trim(),
      ...(everything
        ? {}
        : { lines: chosen.map((l) => ({ orderLineId: l.id, quantity: quantity(l) })) }),
    };
    const signature = JSON.stringify(body);
    if (key.current?.signature !== signature) key.current = { signature, id: randomId() };
    setBusy(true);
    setError(null);
    try {
      const {
        data,
        response,
        error: problem,
      } = await api.POST("/v1/orgs/{orgId}/events/{eventId}/box-office/sales/{orderId}/refunds", {
        params: {
          path: { orgId, eventId, orderId },
          header: { "Idempotency-Key": key.current.id },
        },
        body,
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

  const set = (line: Line, next: number) => {
    setPicked((p) => ({ ...p, [line.id]: Math.max(0, Math.min(next, line.refundableQuantity)) }));
    setError(null);
  };

  return (
    <Screen edges={[]}>
      {title}
      <Text role="body">{t("door.refund.body2")}</Text>
      <Section title={t("door.refund.choose")}>
        <View>
          {lines.map((l, k) => {
            const name = localized(l.name, language);
            const n = quantity(l);
            return (
              <View key={l.id}>
                {k > 0 && <Divider inset={0} />}
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: space[3],
                    paddingVertical: space[2],
                  }}
                >
                  <View style={{ flex: 1, gap: space[1] }}>
                    <Text role="body">{name}</Text>
                    <Text role="caption" tone="muted" numeric>
                      {l.refundableQuantity > 0
                        ? t("door.refund.line", {
                            sold: l.quantity,
                            back: l.refundedQuantity,
                            amount: money(l.unitPriceMinor),
                          })
                        : t("door.refund.lineDone", { count: l.quantity })}
                    </Text>
                  </View>
                  {l.refundableQuantity > 0 ? (
                    <View style={{ flexDirection: "row", alignItems: "center", gap: space[2] }}>
                      <Step
                        label={t("door.refund.less", { name })}
                        glyph="−"
                        disabled={n === 0}
                        onPress={() => set(l, n - 1)}
                      />
                      <View style={{ minWidth: space[6], alignItems: "center" }}>
                        <Text role="body" numeric>
                          {t("door.refund.of", { count: n, total: l.refundableQuantity })}
                        </Text>
                      </View>
                      <Step
                        label={t("door.refund.more", { name })}
                        glyph="+"
                        disabled={n >= l.refundableQuantity}
                        onPress={() => set(l, n + 1)}
                      />
                    </View>
                  ) : null}
                </View>
              </View>
            );
          })}
          <Divider inset={0} />
        </View>
        {lines.length > 0 && left > 0 ? (
          <Text role="label" tone="muted" numeric accessibilityLiveRegion="polite">
            {t(everything ? "door.refund.totalAll" : "door.refund.totalPart", {
              count,
              amount: money(amount),
            })}
          </Text>
        ) : null}
      </Section>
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
      {left <= 0 ? <Banner tone="info">{t("door.refund.nothingLeft")}</Banner> : null}
      {error ? <Banner tone="danger">{error}</Banner> : null}
      <Button
        size="lg"
        block
        loading={busy}
        disabled={left <= 0 || count === 0 || note.trim().length < 3}
        label={t("door.refund.give", { amount: money(amount) })}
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
