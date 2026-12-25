import { problemMessage } from "@beavent/i18n";
import type { Schemas } from "@beavent/api-client";
import {
  Banner,
  Button,
  Chip,
  OptionRow,
  Screen,
  ScreenScroll,
  Section,
  SkeletonRows,
  StepUpSheet,
  SwitchRow,
  Text,
  TextField,
  stepUpRequired,
  useApp,
  ActionBar,
  Bleed,
  Row,
  Rows,
} from "@beavent/native";
import { space } from "@beavent/ui";
import { price } from "@beavent/venue";
import { Stack, useLocalSearchParams } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { View } from "react-native";

import { Step } from "@/components/counter/product-picker";
import { useLoaded } from "@/hooks/use-loaded";
import { useWorkspace } from "@/hooks/use-workspace";
import { minorOrZero } from "@/lib/money";

type Refundable = Schemas["Refundable"];
const REASONS = ["CUSTOMER_REQUEST", "GOODWILL", "ORDER_ADJUSTMENT"] as const;

/**
 * Giving money back for a sale (plan 5.1): chosen items (goods back on the shelf) or an amount, why, a note, and where the
 * money goes. The total follows the choices; one primary action gives it back and then says what happens to each part.
 */
export default function RefundScreen() {
  const { orderId } = useLocalSearchParams<{ orderId: string }>();
  const { api, t, language } = useApp();
  const workspace = useWorkspace();
  const [mode, setMode] = useState<"lines" | "amount">("lines");
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [restock, setRestock] = useState<Record<string, boolean>>({});
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState<(typeof REASONS)[number]>("CUSTOMER_REQUEST");
  const [note, setNote] = useState("");
  const [destination, setDestination] = useState<"ORIGINAL" | "CREDIT">("ORIGINAL");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // A large refund asks for a fresh code (docs/03 §2.6): the same request, with the same key, is sent again after it.
  const [needsCode, setNeedsCode] = useState(false);
  const [result, setResult] = useState<Schemas["RefundResult"] | null>(null);
  // One key per screen, made on the first press: pressing twice, or trying again after a lost answer, gives back nothing
  // more.
  const key = useRef<string | null>(null);

  const [data, reload] = useLoaded(
    useCallback(async (): Promise<Refundable | "error" | "forbidden" | null> => {
      if (workspace.state !== "ready") return null;
      const { data: found, response } = await api.GET(
        "/v1/orgs/{orgId}/orders/{orderId}/refundable",
        { params: { path: { orgId: workspace.orgId, orderId: orderId! } } },
      );
      return found ?? (response.status === 403 ? "forbidden" : "error");
    }, [api, workspace, orderId]),
  );

  const title = <Stack.Screen options={{ title: t("refund.title") }} />;
  if (workspace.state !== "ready" || data === null)
    return (
      <Screen edges={[]}>
        {title}
        <SkeletonRows count={5} />
      </Screen>
    );
  if (data === "forbidden")
    return (
      <Screen edges={[]}>
        {title}
        <Banner tone="warning">{t("mobile.refund.forbidden")}</Banner>
      </Screen>
    );
  if (data === "error")
    return (
      <Screen edges={[]}>
        {title}
        <Banner tone="danger">{t("error.generic")}</Banner>
        <Button block variant="secondary" label={t("action.retry")} onPress={reload} />
      </Screen>
    );

  const money = (minor: number) => price(minor, data.currency, language);
  const chosen = data.lines.filter((l) => (quantities[l.id] ?? 0) > 0);
  const total =
    mode === "amount"
      ? Math.min(minorOrZero(amount), data.refundableMinor)
      : Math.min(
          chosen.reduce((sum, l) => {
            const q = quantities[l.id] ?? 0;
            const leftQ = l.quantity - l.refundedQuantity;
            const leftM = l.totalMinor - l.refundedMinor;
            return sum + (q === leftQ ? leftM : Math.floor((leftM * q) / leftQ));
          }, 0),
          data.refundableMinor,
        );
  const cashDue = data.drawerOpen || destination === "CREDIT";
  const ready = total > 0 && note.trim().length >= 3 && !busy;
  const feeBps = data.feeBackBps[reason];

  async function give() {
    if (workspace.state !== "ready" || !data || typeof data === "string") return;
    key.current ??= `app-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    setBusy(true);
    setError(null);
    const { data: made, error: problem } = await api.POST(
      "/v1/orgs/{orgId}/orders/{orderId}/refunds",
      {
        params: { path: { orgId: workspace.orgId, orderId: orderId! } },
        body: {
          ...(mode === "lines"
            ? {
                lines: chosen.map((l) => ({
                  lineId: l.id,
                  quantity: quantities[l.id] ?? 0,
                  restock: !!restock[l.id],
                })),
              }
            : { amountMinor: minorOrZero(amount) }),
          reason,
          note: note.trim(),
          destination,
          key: key.current,
        },
      },
    );
    setBusy(false);
    if (made) setResult(made);
    else if (stepUpRequired(problem)) setNeedsCode(true);
    else setError(problemMessage(problem, t, { language, fallback: t("refund.error") }));
  }

  if (result)
    return (
      <Screen edges={[]}>
        {title}
        <Banner tone="success">{t("refund.done", { amount: money(result.refundedMinor) })}</Banner>
        <Rows>
          {result.feeBackMinor > 0 ? (
            <Row title={t("refund.fee.back", { amount: money(result.feeBackMinor) })} />
          ) : null}
          {result.given.map((g, i) => (
            <Row
              key={i}
              title={
                g.method === "CASH"
                  ? t("refund.cash", { amount: money(g.amountMinor) })
                  : g.method === "STORE_CREDIT"
                    ? t("refund.credit", { amount: money(g.amountMinor) })
                    : g.method === "GIFT_CARD"
                      ? t("refund.card", { amount: money(g.amountMinor) })
                      : t("refund.online", { amount: money(g.amountMinor) })
              }
            />
          ))}
        </Rows>
      </Screen>
    );

  return (
    <Screen edges={[]} scroll={false}>
      {title}
      <ScreenScroll top>
        <View style={{ gap: space[1] }}>
          <Text role="title1" accessibilityRole="header">
            {t("refund.sale", { number: data.number })}
          </Text>
          <Text role="bodySmall" tone="muted" numeric>
            {t("refund.summary", {
              paid: money(data.paidMinor),
              refunded: money(data.refundedMinor),
              left: money(data.refundableMinor),
            })}
          </Text>
        </View>
        <Text role="bodySmall" tone="muted">
          {t("refund.intro")}
        </Text>

        {data.refundableMinor === 0 ? (
          <Banner tone="info">{t("refund.nothing")}</Banner>
        ) : (
          <>
            <View style={{ flexDirection: "row", gap: space[2], flexWrap: "wrap" }}>
              {(["lines", "amount"] as const).map((m) => (
                <Chip
                  key={m}
                  label={t(`refund.mode.${m}`)}
                  selected={mode === m}
                  onPress={() => setMode(m)}
                />
              ))}
            </View>

            {mode === "lines" ? (
              <Rows>
                {data.lines.map((l) => {
                  const left = l.quantity - l.refundedQuantity;
                  const q = quantities[l.id] ?? 0;
                  return (
                    <View key={l.id}>
                      <Row
                        title={l.description}
                        subtitle={t("refund.line.sub", {
                          amount: money(l.totalMinor - l.refundedMinor),
                          count: String(left),
                        })}
                        trailing={
                          left > 0 ? (
                            <View
                              style={{ flexDirection: "row", alignItems: "center", gap: space[2] }}
                            >
                              <Step
                                label={`− ${l.description}`}
                                glyph="−"
                                disabled={q === 0}
                                onPress={() => setQuantities({ ...quantities, [l.id]: q - 1 })}
                              />
                              <View style={{ minWidth: space[6], alignItems: "center" }}>
                                <Text role="bodyStrong" numeric>
                                  {String(q)}
                                </Text>
                              </View>
                              <Step
                                label={`+ ${l.description}`}
                                glyph="+"
                                disabled={q >= left}
                                onPress={() => setQuantities({ ...quantities, [l.id]: q + 1 })}
                              />
                            </View>
                          ) : undefined
                        }
                      />
                      {l.product && q > 0 ? (
                        <Bleed>
                          <SwitchRow
                            title={t("refund.restock")}
                            value={!!restock[l.id]}
                            onValueChange={(on) => setRestock({ ...restock, [l.id]: on })}
                          />
                        </Bleed>
                      ) : null}
                    </View>
                  );
                })}
              </Rows>
            ) : (
              <TextField
                label={t("refund.amount")}
                value={amount}
                onChangeText={setAmount}
                keyboardType="decimal-pad"
              />
            )}

            <Section title={t("refund.reason")}>
              <Rows>
                {REASONS.map((r) => (
                  <Bleed key={r}>
                    <OptionRow
                      title={t(`refund.reason.${r}`)}
                      selected={reason === r}
                      onPress={() => setReason(r)}
                    />
                  </Bleed>
                ))}
              </Rows>
              {data.feesMinor > 0 && feeBps < 10_000 ? (
                <Text role="caption" tone="muted">
                  {feeBps === 0
                    ? t("refund.fee.kept", { amount: money(data.feesMinor) })
                    : t("refund.fee.part", { percent: String(feeBps / 100) })}
                </Text>
              ) : null}
            </Section>

            <Section title={t("refund.destination")}>
              <Rows>
                {(["ORIGINAL", "CREDIT"] as const).map((d) => (
                  <Bleed key={d}>
                    <OptionRow
                      title={t(`refund.destination.${d}`)}
                      {...(d === "CREDIT" && !data.canCredit
                        ? { subtitle: t("refund.noClient") }
                        : {})}
                      selected={destination === d}
                      onPress={() =>
                        d === "CREDIT" && !data.canCredit ? undefined : setDestination(d)
                      }
                    />
                  </Bleed>
                ))}
              </Rows>
            </Section>

            <TextField
              label={t("refund.note")}
              value={note}
              onChangeText={setNote}
              maxLength={300}
            />

            {!cashDue ? <Banner tone="warning">{t("refund.drawerClosed")}</Banner> : null}
            {error ? <Banner tone="danger">{error}</Banner> : null}
            <StepUpSheet
              visible={needsCode}
              why={t("refund.stepUp.why")}
              onClose={() => setNeedsCode(false)}
              onConfirmed={() => {
                setNeedsCode(false);
                void give();
              }}
            />
          </>
        )}

        {data.refunds.length > 0 ? (
          <Section title={t("refund.past")}>
            <Rows>
              {data.refunds.map((r) => (
                <Row
                  key={r.id}
                  title={t(`refund.method.${r.method}` as "refund.method.CASH")}
                  subtitle={`${t(`refund.status.${r.status}` as "refund.status.SUCCEEDED")} · ${t(
                    `refund.reason.${r.reason}` as "refund.reason.GOODWILL",
                  )}`}
                  trailing={money(r.amountMinor)}
                  trailingTone="strong"
                />
              ))}
            </Rows>
          </Section>
        ) : null}
      </ScreenScroll>
      {data.refundableMinor > 0 ? (
        <ActionBar
          primary={{
            loading: busy,
            disabled: !ready,
            label: t("refund.give", { amount: money(total) }),
            onPress: () => void give(),
          }}
        />
      ) : null}
    </Screen>
  );
}
