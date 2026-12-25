import { problemMessage } from "@beavent/i18n";
import type { Schemas } from "@beavent/api-client";
import type { MessageKey } from "@beavent/i18n";
import { Banner, Button, Chip, Divider, Section, Text, TextField, useApp } from "@beavent/native";
import { space } from "@beavent/ui";
import { price } from "@beavent/venue";
import { useState } from "react";
import { View } from "react-native";

import { minorOrZero } from "@/lib/money";

import { Line } from "./line";

export type DrawerSession = Omit<Schemas["CashDrawerSession"], "locationId">;
type MoveKind = "PAY_IN" | "PAY_OUT" | "DROP";

/** How a call to the API ended, for the forms. */
export interface Outcome {
  ok: boolean;
  status?: number | undefined;
  problem?: unknown;
}

/** The three things a drawer's person does; the screen says which endpoints they are (the till's or an event date's). */
export interface DrawerActions {
  open: (openingFloatMinor: number) => Promise<Outcome>;
  move: (kind: MoveKind, amountMinor: number, note: string | undefined) => Promise<Outcome>;
  close: (countedMinor: number) => Promise<Outcome>;
}

/** The sentence for a count: exact, over by an amount, or short by an amount. */
export function useVariance() {
  const { t, language } = useApp();
  return (v: number, currency: string) => {
    const money = (minor: number) => price(minor, currency, language);
    return v === 0
      ? t("cash.variance.zero")
      : v > 0
        ? t("cash.variance.over", { amount: money(v) })
        : t("cash.variance.short", { amount: money(-v) });
  };
}

/**
 * The cash drawer (plan 4.1, 7.5): while it is open, what should be in it, its movements, putting money in or taking it
 * out, and the count that closes it; closed, opening it with a float; and the earlier counts. Used for the business's
 * own till and for the drawer of one event date. Closing records the counted amount and the difference; it asks for no
 * code (owner decision pending).
 */
export function DrawerView({
  session,
  history,
  actions,
  time,
  dualTime,
  onChanged,
}: {
  session: DrawerSession | null;
  history: readonly DrawerSession[];
  actions: DrawerActions;
  /** An instant as a time of day in the place's zone. */
  time: (iso: string) => string;
  /** The same with the other time convention after it ("08:15 · ጠዋት 2:15"), for the heading; defaults to `time`. */
  dualTime?: (iso: string) => string;
  onChanged: () => void | Promise<void>;
}) {
  const { t, language } = useApp();
  const money = (minor: number, currency = "ETB") => price(minor, currency, language);
  const variance = useVariance();
  return (
    <>
      {session ? (
        <>
          <Section title={t("cash.summary.opened", { time: (dualTime ?? time)(session.openedAt) })}>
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
            <Section title={t("cash.movements")}>
              {session.movements.map((m) => (
                <Line
                  key={m.id}
                  label={t(`cash.kind.${m.kind}` as MessageKey)}
                  caption={`${time(m.at)}${m.note ? ` · ${m.note}` : ""}`}
                  value={`${m.amountMinor < 0 ? "−" : "+"}${money(Math.abs(m.amountMinor), session.currency)}`}
                />
              ))}
              <Divider inset={0} />
            </Section>
          ) : null}

          <MoveForm actions={actions} onSaved={onChanged} />
          <CloseForm session={session} actions={actions} onSaved={onChanged} />
        </>
      ) : (
        <OpenForm actions={actions} onSaved={onChanged} />
      )}

      <Section title={t("cash.history")}>
        {history.length === 0 ? (
          <Text role="body" tone="muted">
            {t("cash.history.empty")}
          </Text>
        ) : (
          <View>
            {history.map((h) => (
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
    </>
  );
}

function useSubmit(onSaved: () => void | Promise<void>) {
  const { t, language } = useApp();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return {
    busy,
    error,
    async run(call: () => Promise<Outcome>, tooMuch?: string) {
      setBusy(true);
      setError(null);
      let r: Outcome;
      try {
        r = await call();
      } catch {
        r = { ok: false, status: 0 };
      }
      setBusy(false);
      if (r.ok) await onSaved();
      else
        setError(
          r.status === 0
            ? t("error.offline")
            : r.status === 422 && tooMuch
              ? tooMuch
              : problemMessage(r.problem, t, { language, fallback: t("counter.checkout.error") }),
        );
      return r.ok;
    },
  };
}

function OpenForm({
  actions,
  onSaved,
}: {
  actions: DrawerActions;
  onSaved: () => void | Promise<void>;
}) {
  const { t } = useApp();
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
        onPress={() => submit.run(() => actions.open(minorOrZero(float)))}
      />
    </Section>
  );
}

function MoveForm({
  actions,
  onSaved,
}: {
  actions: DrawerActions;
  onSaved: () => void | Promise<void>;
}) {
  const { t } = useApp();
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
        disabled={minorOrZero(amount) === 0}
        label={t("cash.move.save")}
        onPress={async () => {
          const ok = await submit.run(
            () => actions.move(kind, minorOrZero(amount), note.trim() || undefined),
            t("cash.move.tooMuch"),
          );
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
  session,
  actions,
  onSaved,
}: {
  session: DrawerSession;
  actions: DrawerActions;
  onSaved: () => void | Promise<void>;
}) {
  const { t, language } = useApp();
  const variance = useVariance();
  const [counted, setCounted] = useState("");
  const submit = useSubmit(onSaved);
  const typed = counted.trim() !== "";
  const difference = minorOrZero(counted) - session.expectedMinor;
  return (
    <Section title={t("cash.close.title")}>
      <TextField
        label={t("cash.close.counted")}
        keyboardType="decimal-pad"
        value={counted}
        onChangeText={setCounted}
      />
      {typed ? (
        <Banner tone={difference === 0 ? "success" : difference < 0 ? "danger" : "warning"}>
          {`${t("door.drawer.expected", {
            amount: price(session.expectedMinor, session.currency, language),
          })} · ${variance(difference, session.currency)}`}
        </Banner>
      ) : null}
      {submit.error ? <Banner tone="danger">{submit.error}</Banner> : null}
      <Button
        block
        loading={submit.busy}
        disabled={!typed}
        label={t("cash.close")}
        onPress={() => submit.run(() => actions.close(minorOrZero(counted)))}
      />
    </Section>
  );
}
