import type { Schemas } from "@beavent/api-client";
import {
  Banner,
  Button,
  Group,
  OptionRow,
  Section,
  Text,
  TextField,
  useApp,
} from "@beavent/native";
import { space } from "@beavent/ui";
import { minorFromInput } from "@beavent/money";
import { price } from "@beavent/venue";
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";

const REASONS = ["SERVICE_PROBLEM", "CHANGED_PLANS", "OTHER"] as const;

/**
 * Asking the business for money back for a booking (plan 5.2): where a request stands (waiting, approved, declined with
 * what the business wrote) and, while something paid online can be given back and no request waits, the form to ask.
 * Shows nothing when there is nothing to ask for and nothing was asked.
 */
export function AskForRefund({
  appointmentId,
  business,
}: {
  appointmentId: string;
  business: string;
}) {
  const { api, t, language } = useApp();
  const [state, setState] = useState<Schemas["MyRefundRequest"] | null>(null);
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState<(typeof REASONS)[number]>("SERVICE_PROBLEM");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api
      .GET("/v1/me/appointments/{appointmentId}/refund-request", {
        params: { path: { appointmentId } },
      })
      .then(({ data }) => data && setState(data))
      .catch(() => undefined); // an optional panel: if it cannot be read, the booking is shown without it
  }, [api, appointmentId]);
  useEffect(load, [load]);

  if (!state) return null;
  const money = (minorAmount: number) => price(minorAmount, state.currency, language);
  const latest = state.latest;
  if (!state.canAsk && !latest) return null;

  async function send() {
    if (!state) return;
    setError(null);
    // An empty field asks for everything that can be given back; something typed must be an exact amount.
    const asked = amount.trim() === "" ? undefined : minorFromInput(amount, state.currency);
    if (asked === null || asked === 0) {
      setError(t("refundRequest.amountInvalid"));
      return;
    }
    setBusy(true);
    const { data } = await api.POST("/v1/me/appointments/{appointmentId}/refund-request", {
      params: { path: { appointmentId } },
      body: { amountMinor: asked, reason, message: message.trim() },
    });
    setBusy(false);
    if (data) {
      setState(data);
      setOpen(false);
      setAmount("");
      setMessage("");
    } else setError(t("refundRequest.error"));
  }

  async function withdraw() {
    setBusy(true);
    await api.DELETE("/v1/me/appointments/{appointmentId}/refund-request", {
      params: { path: { appointmentId } },
    });
    setBusy(false);
    load();
  }

  return (
    <Section title={t("refundRequest.title")}>
      {latest && latest.status === "PENDING" ? (
        <View style={{ gap: space[3] }}>
          <Banner tone="info">
            {t("refundRequest.pending", { amount: money(latest.requestedMinor), business })}
          </Banner>
          <View style={{ flexDirection: "row" }}>
            <Button
              variant="secondary"
              loading={busy}
              label={t("refundRequest.withdraw")}
              onPress={withdraw}
            />
          </View>
        </View>
      ) : null}
      {latest && (latest.status === "APPROVED" || latest.status === "DECLINED") ? (
        <View style={{ gap: space[1] }}>
          <Banner tone={latest.status === "APPROVED" ? "success" : "info"}>
            {latest.status === "APPROVED"
              ? t("refundRequest.approved", { amount: money(latest.approvedMinor ?? 0), business })
              : t("refundRequest.declined", { business })}
          </Banner>
          {latest.decisionNote ? (
            <Text role="caption" tone="muted">
              {t("refundRequest.note", { note: latest.decisionNote })}
            </Text>
          ) : null}
        </View>
      ) : null}

      {state.canAsk && !open ? (
        <View style={{ flexDirection: "row" }}>
          <Button
            variant="secondary"
            label={t("refundRequest.ask")}
            onPress={() => setOpen(true)}
          />
        </View>
      ) : null}
      {state.canAsk && open ? (
        <View style={{ gap: space[4] }}>
          <Text role="body">
            {t("refundRequest.intro", { amount: money(state.askableMinor), business })}
          </Text>
          <TextField
            label={t("refundRequest.amount")}
            value={amount}
            onChangeText={setAmount}
            placeholder={String(state.askableMinor / 100)}
            keyboardType="decimal-pad"
          />
          <View style={{ gap: space[2] }}>
            <Text role="label">{t("refundRequest.reason")}</Text>
            <Group>
              {REASONS.map((r) => (
                <OptionRow
                  key={r}
                  title={t(`refundRequest.reason.${r}`)}
                  selected={reason === r}
                  onPress={() => setReason(r)}
                />
              ))}
            </Group>
          </View>
          <TextField
            label={t("refundRequest.message")}
            value={message}
            onChangeText={setMessage}
            multiline
            maxLength={500}
          />
          {error ? (
            <Text role="label" tone="danger" accessibilityLiveRegion="polite">
              {error}
            </Text>
          ) : null}
          <Button
            block
            loading={busy}
            disabled={message.trim().length < 3}
            label={t("refundRequest.send")}
            onPress={send}
          />
        </View>
      ) : null}
    </Section>
  );
}
