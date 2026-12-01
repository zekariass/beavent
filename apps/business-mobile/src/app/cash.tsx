import type { Schemas } from "@beavent/api-client";
import {
  Banner,
  Button,
  Chip,
  Divider,
  Screen,
  Section,
  SkeletonRows,
  Text,
  TextField,
  useApp,
} from "@beavent/native";
import { space } from "@beavent/ui";
import { price } from "@beavent/venue";
import { Stack } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";

import type { MessageKey } from "@beavent/i18n";
import { useRange } from "@/components/visit";
import { useLoaded } from "@/hooks/use-loaded";
import { useWorkspace } from "@/hooks/use-workspace";
import { parseBirr, problemText } from "@/lib/money";

type State = Schemas["CashDrawerState"];
type MoveKind = "PAY_IN" | "PAY_OUT" | "DROP";

/** The cash drawer of the location (plan 4.1): open with a float, cash sales and movements, count and close. */
export default function CashScreen() {
  const { api, t, language } = useApp();
  const workspace = useWorkspace();
  const zone = workspace.state === "ready" ? workspace.location.timezone : "Africa/Addis_Ababa";
  const range = useRange(zone);
  const time = (iso: string) => range(iso, iso).standard.split("–")[0] ?? "";

  const [state, load] = useLoaded(
    useCallback(async (): Promise<State | "error" | null> => {
      if (workspace.state !== "ready") return null;
      const { data } = await api.GET("/v1/orgs/{orgId}/cash-drawer", {
        params: { path: { orgId: workspace.orgId }, query: { locationId: workspace.location.id } },
      });
      return data ?? "error";
    }, [api, workspace]),
  );

  const title = <Stack.Screen options={{ title: t("cash.title") }} />;
  if (workspace.state !== "ready" || state === null)
    return (
      <Screen edges={[]}>
        {title}
        <SkeletonRows count={4} />
      </Screen>
    );
  if (state === "error")
    return (
      <Screen edges={[]}>
        {title}
        <Banner tone="danger">{t("error.generic")}</Banner>
        <Button block variant="secondary" label={t("action.retry")} onPress={load} />
      </Screen>
    );

  const orgId = workspace.orgId;
  const session = state.session ?? null;
  const money = (minor: number, currency = "ETB") => price(minor, currency, language);
  const variance = (v: number, currency: string) =>
    v === 0
      ? t("cash.variance.zero")
      : v > 0
        ? t("cash.variance.over", { amount: money(v, currency) })
        : t("cash.variance.short", { amount: money(-v, currency) });

  return (
    <Screen edges={[]}>
      {title}
      {session ? (
        <>
          <Section title={t("cash.summary.opened", { time: time(session.openedAt) })}>
            <View>
              {(
                [
                  [t("cash.summary.float"), session.openingFloatMinor],
                  [t("cash.summary.sales"), session.salesMinor],
                  [t("cash.summary.payIn"), session.payInMinor],
                  [t("cash.summary.payOut"), -session.payOutMinor],
                ] as const
              ).map(([label, amount]) => (
                <Line key={label} label={label} value={money(amount, session.currency)} />
              ))}
              <Line
                strong
                label={t("cash.summary.expected")}
                value={money(session.expectedMinor, session.currency)}
              />
              <Divider inset={0} />
            </View>
          </Section>

          {session.movements.length > 0 ? (
            <View>
              {session.movements.map((m) => (
                <Line
                  key={m.id}
                  label={t(`cash.kind.${m.kind}` as MessageKey)}
                  caption={`${time(m.at)}${m.note ? ` · ${m.note}` : ""}`}
                  value={`${m.amountMinor < 0 ? "−" : "+"}${money(Math.abs(m.amountMinor), session.currency)}`}
                />
              ))}
              <Divider inset={0} />
            </View>
          ) : null}

          <MoveForm orgId={orgId} sessionId={session.id} onSaved={load} />
          <CloseForm orgId={orgId} sessionId={session.id} onSaved={load} />
        </>
      ) : (
        <OpenForm orgId={orgId} locationId={workspace.location.id} onSaved={load} />
      )}

      <Section title={t("cash.history")}>
        {state.history.length === 0 ? (
          <Text role="body" tone="muted">
            {t("cash.history.empty")}
          </Text>
        ) : (
          <View>
            {state.history.map((h) => (
              <View key={h.id}>
                <Divider inset={0} />
                <View style={{ paddingVertical: space[3], gap: space[1] }}>
                  <Text role="body" numeric>
                    {time(h.openedAt)} – {h.closedAt ? time(h.closedAt) : ""}
                  </Text>
                  <Text role="caption" tone="muted" numeric>
                    {t("cash.history.row", {
                      expected: money(h.expectedMinor, h.currency),
                      counted: money(h.countedMinor ?? 0, h.currency),
                    })}
                  </Text>
                  <Text role="label" tone={(h.varianceMinor ?? 0) === 0 ? "default" : "danger"}>
                    {variance(h.varianceMinor ?? 0, h.currency)}
                  </Text>
                </View>
              </View>
            ))}
            <Divider inset={0} />
          </View>
        )}
      </Section>
    </Screen>
  );
}

function Line({
  label,
  caption,
  value,
  strong,
}: {
  label: string;
  caption?: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <View>
      <Divider inset={0} />
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: space[4],
          paddingVertical: space[3],
        }}
      >
        <View style={{ flex: 1, gap: space[1] }}>
          <Text role={strong ? "labelStrong" : "body"}>{label}</Text>
          {caption ? (
            <Text role="caption" tone="muted" numeric>
              {caption}
            </Text>
          ) : null}
        </View>
        <Text role={strong ? "labelStrong" : "body"} numeric>
          {value}
        </Text>
      </View>
    </View>
  );
}

function useSubmit(onSaved: () => void | Promise<void>) {
  const { t } = useApp();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return {
    busy,
    error,
    async run(
      call: () => Promise<{ ok: boolean; status?: number; problem?: unknown }>,
      tooMuch?: string,
    ) {
      setBusy(true);
      setError(null);
      const r = await call();
      setBusy(false);
      if (r.ok) await onSaved();
      else
        setError(
          r.status === 422 && tooMuch
            ? tooMuch
            : problemText(r.problem, t("counter.checkout.error")),
        );
      return r.ok;
    },
  };
}

function OpenForm({
  orgId,
  locationId,
  onSaved,
}: {
  orgId: string;
  locationId: string;
  onSaved: () => void | Promise<void>;
}) {
  const { api, t } = useApp();
  const [float, setFloat] = useState("0");
  const submit = useSubmit(onSaved);
  return (
    <Section title={t("cash.closed")}>
      <Text role="body" tone="muted">
        {t("cash.intro")}
      </Text>
      <TextField
        label={t("cash.open.float")}
        keyboardType="decimal-pad"
        value={float}
        onChangeText={setFloat}
      />
      {submit.error ? <Banner tone="danger">{submit.error}</Banner> : null}
      <Button
        block
        loading={submit.busy}
        label={t("cash.open")}
        onPress={() =>
          submit.run(async () => {
            const { data, error, response } = await api.POST("/v1/orgs/{orgId}/cash-drawer/open", {
              params: { path: { orgId } },
              body: { locationId, openingFloatMinor: parseBirr(float) },
            });
            return { ok: !!data, status: response.status, problem: error };
          })
        }
      />
    </Section>
  );
}

function MoveForm({
  orgId,
  sessionId,
  onSaved,
}: {
  orgId: string;
  sessionId: string;
  onSaved: () => void | Promise<void>;
}) {
  const { api, t } = useApp();
  const [kind, setKind] = useState<MoveKind>("PAY_IN");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const submit = useSubmit(onSaved);
  return (
    <Section title={t("cash.move.title")}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[2] }}>
        {(["PAY_IN", "PAY_OUT", "DROP"] as const).map((k) => (
          <Chip
            key={k}
            selected={kind === k}
            label={t(`cash.move.${k}` as MessageKey)}
            onPress={() => setKind(k)}
          />
        ))}
      </View>
      <TextField
        label={t("cash.move.amount")}
        keyboardType="decimal-pad"
        value={amount}
        onChangeText={setAmount}
      />
      <TextField label={t("cash.move.note")} value={note} onChangeText={setNote} maxLength={200} />
      {submit.error ? <Banner tone="danger">{submit.error}</Banner> : null}
      <Button
        block
        variant="secondary"
        loading={submit.busy}
        disabled={parseBirr(amount) === 0}
        label={t("cash.move.save")}
        onPress={async () => {
          const ok = await submit.run(async () => {
            const { data, error, response } = await api.POST(
              "/v1/orgs/{orgId}/cash-drawer/{sessionId}/movements",
              {
                params: { path: { orgId, sessionId } },
                body: { kind, amountMinor: parseBirr(amount), note: note.trim() || undefined },
              },
            );
            return { ok: !!data, status: response.status, problem: error };
          }, t("cash.move.tooMuch"));
          if (ok) {
            setAmount("");
            setNote("");
          }
        }}
      />
    </Section>
  );
}

function CloseForm({
  orgId,
  sessionId,
  onSaved,
}: {
  orgId: string;
  sessionId: string;
  onSaved: () => void | Promise<void>;
}) {
  const { api, t } = useApp();
  const [counted, setCounted] = useState("");
  const submit = useSubmit(onSaved);
  return (
    <Section title={t("cash.close.title")}>
      <TextField
        label={t("cash.close.counted")}
        keyboardType="decimal-pad"
        value={counted}
        onChangeText={setCounted}
      />
      {submit.error ? <Banner tone="danger">{submit.error}</Banner> : null}
      <Button
        block
        loading={submit.busy}
        disabled={counted.trim() === ""}
        label={t("cash.close")}
        onPress={() =>
          submit.run(async () => {
            const { data, error, response } = await api.POST(
              "/v1/orgs/{orgId}/cash-drawer/{sessionId}/close",
              {
                params: { path: { orgId, sessionId } },
                body: { countedMinor: parseBirr(counted) },
              },
            );
            return { ok: !!data, status: response.status, problem: error };
          })
        }
      />
    </Section>
  );
}
