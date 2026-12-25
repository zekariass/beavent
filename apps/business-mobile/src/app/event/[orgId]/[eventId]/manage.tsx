import { problemMessage } from "@beavent/i18n";
import type { Schemas } from "@beavent/api-client";
import type { MessageKey } from "@beavent/i18n";
import {
  Banner,
  BottomSheet,
  Button,
  Divider,
  Group,
  OptionRow,
  Screen,
  Section,
  SkeletonRows,
  Text,
  TextField,
  stepUpRequired,
  useApp,
} from "@beavent/native";
import { space } from "@beavent/ui";
import { price } from "@beavent/venue";
import { Stack, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";

import { useGuarded, type Attempt } from "@/components/guarded";
import { Line } from "@/components/line";
import { useNow } from "@/door/use-now";
import { useLoaded } from "@/hooks/use-loaded";
import { DEFAULT_ZONE, whenOf } from "@/lib/when";
import { cancelNumbers, datesToCome, parsePostpone, type PostponeFields } from "@/logic/ops";

type Detail = Schemas["EventDetail"];
type Action = Schemas["LifecycleAction"];
type Sales = Schemas["SalesReport"];
type Loaded = {
  event: Detail;
  history: Action[];
  sales: Sales | null;
};

/**
 * The event's controls (plan 6.6): pause or resume sales, move a date, cancel the event or one date, and what was done
 * so far with the refund progress of a cancellation. Postponing and cancelling cannot be undone, so each asks a second
 * question that says what it will do, and then a fresh code. Needs `events.publish` for the business.
 */
export default function ManageScreen() {
  const { orgId, eventId } = useLocalSearchParams<{ orgId: string; eventId: string }>();
  const { api, t } = useApp();
  const [done, setDone] = useState<string | null>(null);

  const [state, reload] = useLoaded(
    useCallback(async (): Promise<Loaded | "error" | "forbidden" | null> => {
      try {
        const path = { params: { path: { orgId, eventId } } };
        const [event, history, sales] = await Promise.all([
          api.GET("/v1/orgs/{orgId}/events/{eventId}", path),
          api.GET("/v1/orgs/{orgId}/events/{eventId}/lifecycle", path),
          api.GET("/v1/orgs/{orgId}/events/{eventId}/sales", path),
        ]);
        if (!event.data)
          return event.response.status === 403 || event.response.status === 404
            ? "forbidden"
            : "error";
        return {
          event: event.data,
          history: history.data?.items ?? [],
          sales: sales.data ?? null,
        };
      } catch {
        return "error";
      }
    }, [api, orgId, eventId]),
  );

  const title = <Stack.Screen options={{ title: t("events.ops.step.manage") }} />;
  if (state === null)
    return (
      <Screen edges={[]}>
        {title}
        <SkeletonRows count={5} />
      </Screen>
    );
  if (state === "forbidden")
    return (
      <Screen edges={[]}>
        {title}
        <Banner tone="warning">{t("events.app.manage.forbidden")}</Banner>
      </Screen>
    );
  if (state === "error")
    return (
      <Screen edges={[]}>
        {title}
        <Banner tone="danger">{t("events.app.manage.error")}</Banner>
        <Button block variant="secondary" label={t("action.retry")} onPress={reload} />
      </Screen>
    );

  const { event, history, sales } = state;
  const finished = (message: string) => {
    setDone(message);
    reload();
  };
  return (
    <Screen edges={[]}>
      {title}
      <Text role="label" tone="muted">
        {t("events.ops.manage.status", {
          status: t(`portal.events.status.${event.status}` as MessageKey),
        })}
      </Text>
      {done ? <Banner tone="success">{done}</Banner> : null}
      <Controls
        orgId={orgId}
        eventId={eventId}
        event={event}
        sales={sales}
        onDone={finished}
        onStart={() => setDone(null)}
      />
      <Section title={t("events.ops.history.title")}>
        <History items={history} zone={event.schedule?.timezone ?? DEFAULT_ZONE} />
      </Section>
    </Screen>
  );
}

function Controls({
  orgId,
  eventId,
  event,
  sales,
  onDone,
  onStart,
}: {
  orgId: string;
  eventId: string;
  event: Detail;
  sales: Sales | null;
  onDone: (message: string) => void;
  onStart: () => void;
}) {
  const { t } = useApp();
  const now = useNow();
  const over = ["CANCELLED", "COMPLETED", "ARCHIVED"].includes(event.status);
  const paused = event.status === "SALES_PAUSED";
  const onSale = event.status === "PUBLISHED";
  const zone = event.schedule?.timezone ?? DEFAULT_ZONE;
  const dates = datesToCome(
    event.occurrences.map((o) => ({ ...o, status: undefined as string | undefined })),
    now,
  );
  if (over) return <Text role="body">{t("events.ops.cancel.over")}</Text>;
  return (
    <>
      {onSale || paused ? (
        <PauseResume
          orgId={orgId}
          eventId={eventId}
          paused={paused}
          onDone={onDone}
          onStart={onStart}
        />
      ) : null}
      {onSale || paused ? (
        <Postpone
          orgId={orgId}
          eventId={eventId}
          zone={zone}
          dates={dates}
          onDone={onDone}
          onStart={onStart}
        />
      ) : null}
      <Cancel
        orgId={orgId}
        eventId={eventId}
        dates={dates}
        sales={sales}
        onDone={onDone}
        onStart={onStart}
      />
    </>
  );
}

type DateRow = { id: string; startsAt: string; endsAt: string; slotLabel?: string | undefined };

/** The date to act on, when the event has several: a row each; one date needs no question. */
function DateChoice({
  dates,
  zone,
  value,
  onChange,
  allLabel,
}: {
  dates: DateRow[];
  zone: string;
  value: string | undefined;
  onChange: (id: string | undefined) => void;
  allLabel?: string;
}) {
  const { display } = useApp();
  if (dates.length < 2 && !allLabel) return null;
  return (
    <Group>
      {allLabel ? (
        <OptionRow
          title={allLabel}
          selected={value === undefined}
          onPress={() => onChange(undefined)}
        />
      ) : null}
      {dates.map((d) => {
        const w = whenOf(d.startsAt, display, zone);
        return (
          <OptionRow
            key={d.id}
            title={`${w.line}${d.slotLabel ? ` · ${d.slotLabel}` : ""}`}
            subtitle={w.secondLine}
            selected={value === d.id}
            onPress={() => onChange(d.id)}
          />
        );
      })}
    </Group>
  );
}

function PauseResume({
  orgId,
  eventId,
  paused,
  onDone,
  onStart,
}: {
  orgId: string;
  eventId: string;
  paused: boolean;
  onDone: (message: string) => void;
  onStart: () => void;
}) {
  const { api, t, language } = useApp();
  const [reason, setReason] = useState("");
  const guarded = useGuarded(
    async (): Promise<Attempt> => {
      const path = { params: { path: { orgId, eventId } } };
      const { response, error } = paused
        ? await api.POST("/v1/orgs/{orgId}/events/{eventId}/resume", path)
        : await api.POST("/v1/orgs/{orgId}/events/{eventId}/pause", {
            ...path,
            body: reason.trim() ? { reason: reason.trim() } : {},
          });
      if (response.ok) return { ok: true };
      return {
        ok: false,
        error: problemMessage(error, t, { language, fallback: t("events.ops.error") }),
      };
    },
    () => onDone(t(paused ? "events.ops.resume.done" : "events.ops.pause.done")),
    t("events.ops.stepUp.why"),
  );
  return (
    <Section title={t(paused ? "events.ops.resume.title" : "events.ops.pause.title")}>
      {!paused ? (
        <>
          <Text role="body" tone="muted">
            {t("events.ops.pause.body")}
          </Text>
          <TextField
            label={t("events.ops.pause.reason")}
            value={reason}
            onChangeText={setReason}
            maxLength={500}
          />
        </>
      ) : null}
      {guarded.error ? <Banner tone="danger">{guarded.error}</Banner> : null}
      <Button
        block
        variant={paused ? "primary" : "secondary"}
        loading={guarded.busy}
        label={t(paused ? "events.ops.resume.action" : "events.ops.pause.action")}
        onPress={() => {
          onStart();
          void guarded.run();
        }}
      />
      {guarded.sheet}
    </Section>
  );
}

const EMPTY_POSTPONE: PostponeFields = {
  startDate: "",
  startTime: "",
  endDate: "",
  endTime: "",
  doorsTime: "",
  refundWindowDays: "14",
  reason: "",
};

function Postpone({
  orgId,
  eventId,
  zone,
  dates,
  onDone,
  onStart,
}: {
  orgId: string;
  eventId: string;
  zone: string;
  dates: DateRow[];
  onDone: (message: string) => void;
  onStart: () => void;
}) {
  const { api, t, display, language } = useApp();
  const now = useNow();
  const [date, setDate] = useState<string | undefined>(dates[0]?.id);
  const [form, setForm] = useState<PostponeFields>(EMPTY_POSTPONE);
  const [problem, setProblem] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const set = (key: keyof PostponeFields) => (value: string) =>
    setForm((f) => ({ ...f, [key]: value }));
  const parsed = parsePostpone(form, zone, now);

  const guarded = useGuarded(
    async (): Promise<Attempt> => {
      if (!parsed.ok) return { ok: false, error: t("events.ops.error") };
      const { response, error } = await api.POST("/v1/orgs/{orgId}/events/{eventId}/postpone", {
        params: { path: { orgId, eventId } },
        body: { ...(date ? { occurrenceId: date } : {}), ...parsed.body },
      });
      if (response.ok) return { ok: true };
      if (stepUpRequired(error)) return { ok: false, stepUp: true };
      return {
        ok: false,
        error: problemMessage(error, t, { language, fallback: t("events.ops.error") }),
      };
    },
    () => {
      setAsking(false);
      setForm(EMPTY_POSTPONE);
      onDone(t("events.ops.postpone.done"));
    },
    t("events.ops.stepUp.why"),
  );

  const current = dates.find((d) => d.id === date);
  const from = current ? whenOf(current.startsAt, display, zone).line : "";
  const to = parsed.ok ? whenOf(parsed.body.startsAt, display, zone).line : "";
  if (dates.length === 0) return null;
  return (
    <Section title={t("events.ops.postpone.title")}>
      <Text role="body" tone="muted">
        {t("events.ops.postpone.body")}
      </Text>
      <DateChoice dates={dates} zone={zone} value={date} onChange={setDate} />
      <Text role="caption" tone="muted">
        {t("events.app.postpone.zoneHelp", { zone })}
      </Text>
      <TextField
        label={t("events.ops.postpone.startDate")}
        helper={t("events.app.postpone.dateHelp")}
        value={form.startDate}
        onChangeText={set("startDate")}
        keyboardType="numbers-and-punctuation"
        maxLength={10}
        error={
          problem === "start" || problem === "past"
            ? t(`events.app.postpone.error.${problem}`)
            : null
        }
      />
      <TextField
        label={t("events.ops.postpone.startTime")}
        helper={t("events.app.postpone.timeHelp")}
        value={form.startTime}
        onChangeText={set("startTime")}
        keyboardType="numbers-and-punctuation"
        maxLength={5}
      />
      <TextField
        label={t("events.ops.postpone.endDate")}
        helper={t("events.app.postpone.endDateHelp")}
        value={form.endDate}
        onChangeText={set("endDate")}
        keyboardType="numbers-and-punctuation"
        maxLength={10}
      />
      <TextField
        label={t("events.ops.postpone.endTime")}
        helper={t("events.app.postpone.timeHelp")}
        value={form.endTime}
        onChangeText={set("endTime")}
        keyboardType="numbers-and-punctuation"
        maxLength={5}
        error={problem === "end" ? t("events.app.postpone.error.end") : null}
      />
      <TextField
        label={t("events.ops.postpone.doors")}
        helper={t("events.app.postpone.timeHelp")}
        value={form.doorsTime}
        onChangeText={set("doorsTime")}
        keyboardType="numbers-and-punctuation"
        maxLength={5}
        error={problem === "doors" ? t("events.app.postpone.error.doors") : null}
      />
      <TextField
        label={t("events.ops.postpone.window")}
        value={form.refundWindowDays}
        onChangeText={set("refundWindowDays")}
        keyboardType="number-pad"
        maxLength={2}
        error={problem === "window" ? t("events.app.postpone.error.window") : null}
      />
      <TextField
        label={t("events.ops.postpone.reason")}
        value={form.reason}
        onChangeText={set("reason")}
        maxLength={500}
      />
      <Button
        block
        variant="secondary"
        label={t("events.app.postpone.review")}
        onPress={() => {
          onStart();
          if (parsed.ok) {
            setProblem(null);
            setAsking(true);
          } else setProblem(parsed.problem);
        }}
      />
      <BottomSheet
        visible={asking && !guarded.needsCode}
        onClose={() => setAsking(false)}
        title={t("events.ops.postpone.title")}
        closeLabel={t("mobile.stepUp.close")}
        footer={
          <>
            <Button
              block
              loading={guarded.busy}
              label={t("events.ops.postpone.action")}
              onPress={() => void guarded.run()}
            />
            <Button
              block
              variant="secondary"
              disabled={guarded.busy}
              label={t("events.ops.cancel.keep")}
              onPress={() => setAsking(false)}
            />
          </>
        }
      >
        <View style={{ gap: space[3] }}>
          <Text role="body">{t("events.ops.postpone.confirm")}</Text>
          <Text role="body" numeric>
            {t("events.ops.history.moved", { from, to })}
          </Text>
          {parsed.ok && parsed.body.refundWindowDays !== undefined ? (
            <Text role="label" tone="muted" numeric>
              {t("events.ops.postpone.window")}: {parsed.body.refundWindowDays}
            </Text>
          ) : null}
          {guarded.error ? <Banner tone="danger">{guarded.error}</Banner> : null}
        </View>
      </BottomSheet>
      {guarded.sheet}
    </Section>
  );
}

function Cancel({
  orgId,
  eventId,
  dates,
  sales,
  onDone,
  onStart,
}: {
  orgId: string;
  eventId: string;
  dates: DateRow[];
  sales: Sales | null;
  onDone: (message: string) => void;
  onStart: () => void;
}) {
  const { api, t, language } = useApp();
  const [date, setDate] = useState<string | undefined>(undefined);
  const [reason, setReason] = useState("");
  const [asking, setAsking] = useState(false);
  const guarded = useGuarded(
    async (): Promise<Attempt> => {
      const { response, error } = await api.POST("/v1/orgs/{orgId}/events/{eventId}/cancel", {
        params: { path: { orgId, eventId } },
        body: {
          ...(date ? { occurrenceId: date } : {}),
          ...(reason.trim() ? { reason: reason.trim() } : {}),
        },
      });
      if (response.ok) return { ok: true };
      if (stepUpRequired(error)) return { ok: false, stepUp: true };
      return {
        ok: false,
        error: problemMessage(error, t, { language, fallback: t("events.ops.error") }),
      };
    },
    () => {
      setAsking(false);
      setReason("");
      onDone(t("events.ops.cancel.done"));
    },
    t("events.ops.stepUp.why"),
  );
  // The numbers of what is cancelled: the date's own when one is chosen, else the whole event's.
  const scope = date ? sales?.dates.find((x) => x.occurrenceId === date) : undefined;
  const numbers = sales
    ? cancelNumbers(scope ? scope.money : sales.money, scope ? scope.sold : sales.ticketsSold)
    : null;
  return (
    <Section title={t("events.ops.cancel.title")}>
      <Text role="body" tone="muted">
        {t("events.ops.cancel.body")}
      </Text>
      <Text role="label" tone="muted">
        {t("events.ops.cancel.scope")}
      </Text>
      <DateChoice
        dates={dates}
        zone={DEFAULT_ZONE}
        value={date}
        onChange={setDate}
        allLabel={dates.length > 1 ? t("events.ops.cancel.all") : undefined}
      />
      <TextField
        label={t("events.ops.cancel.reason")}
        value={reason}
        onChangeText={setReason}
        maxLength={500}
      />
      <Button
        block
        variant="secondary"
        label={t("events.ops.cancel.action")}
        onPress={() => {
          onStart();
          setAsking(true);
        }}
      />
      <BottomSheet
        visible={asking && !guarded.needsCode}
        onClose={() => setAsking(false)}
        title={t("events.ops.cancel.title")}
        closeLabel={t("mobile.stepUp.close")}
        footer={
          <>
            <Button
              block
              variant="destructive"
              loading={guarded.busy}
              label={t("events.ops.cancel.confirm")}
              onPress={() => void guarded.run()}
            />
            <Button
              block
              variant="secondary"
              disabled={guarded.busy}
              label={t("events.ops.cancel.keep")}
              onPress={() => setAsking(false)}
            />
          </>
        }
      >
        <View style={{ gap: space[3] }}>
          <Text role="bodyStrong">
            {numbers && sales
              ? t("events.ops.cancel.summary", {
                  tickets: numbers.tickets,
                  amount: price(numbers.refundMinor, sales.currency, language),
                })
              : t("events.app.cancel.noNumbers")}
          </Text>
          {guarded.error ? <Banner tone="danger">{guarded.error}</Banner> : null}
        </View>
      </BottomSheet>
      {guarded.sheet}
    </Section>
  );
}

/** What was done to the event, newest first, with where the refunds of a cancellation stand. */
function History({ items, zone }: { items: Action[]; zone: string }) {
  const { t, language, display } = useApp();
  if (items.length === 0)
    return (
      <Text role="body" tone="muted">
        {t("events.ops.history.none")}
      </Text>
    );
  return (
    <View>
      {items.map((a) => {
        const money = (minor: number) => price(minor, a.currency ?? "ETB", language);
        const lines = [
          whenOf(a.at, display, zone).line,
          a.reason ?? "",
          a.kind === "POSTPONE" && a.oldStartsAt && a.newStartsAt
            ? t("events.ops.history.moved", {
                from: whenOf(a.oldStartsAt, display, zone).line,
                to: whenOf(a.newStartsAt, display, zone).line,
              })
            : "",
          a.kind === "POSTPONE" && a.refundWindowEndsAt
            ? t("events.ops.history.window", {
                time: whenOf(a.refundWindowEndsAt, display, zone).line,
              })
            : "",
          a.kind === "CANCEL"
            ? `${t("events.ops.history.voided", { count: a.ticketsVoided })} · ${t(
                "events.ops.history.progress",
                { done: a.ordersRefunded, total: a.ordersToRefund, amount: money(a.refundedMinor) },
              )}`
            : "",
          a.kind === "CANCEL" ? t(`events.ops.history.state.${a.state}` as MessageKey) : "",
        ].filter(Boolean);
        return (
          <View key={a.id}>
            <Line
              label={t(`events.ops.history.${a.kind}` as MessageKey)}
              caption={lines.join("\n")}
            />
            {a.kind === "CANCEL" && a.state === "AWAITING_PREFUND" ? (
              <View style={{ paddingBottom: space[3] }}>
                <Banner tone="danger">
                  {t("events.ops.prefund", { amount: money(a.shortfallMinor) })}
                </Banner>
              </View>
            ) : null}
          </View>
        );
      })}
      <Divider inset={0} />
    </View>
  );
}
