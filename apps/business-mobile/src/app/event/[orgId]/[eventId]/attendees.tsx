import type { Schemas } from "@beavent/api-client";
import { localized, type MessageKey } from "@beavent/i18n";
import {
  Banner,
  BottomSheet,
  Button,
  Chip,
  EmptyState,
  Screen,
  SearchField,
  SkeletonRows,
  StatusLabel,
  Text,
  TextField,
  stepUpRequired,
  useApp,
} from "@beavent/native";
import { space } from "@beavent/ui";
import { Stack, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";

import { useEvent } from "@/access/use-event";
import { useGuarded } from "@/components/guarded";
import { Row, Rows } from "@/components/rows";
import { enteredLine } from "@/door/entered";
import { whenOf } from "@/lib/when";
import { problemText } from "@/lib/money";

type Attendee = Schemas["Attendee"];
type Arrived = "ALL" | "IN" | "NOT";
type State =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "forbidden" }
  | { kind: "ready"; rows: Attendee[]; next: string | undefined; matching: number; busy: boolean };

/**
 * Who has a ticket (plan 6.6): one row per ticket with the holder, the serial, the ticket type, the date and whether they
 * came in; a search by name, serial, order number or the end of a phone number, and a filter by who has arrived. A phone
 * number or email shows only when the API sends it (people who may see contact details). There is no spreadsheet in the
 * app: it asks for a code and holds people's details, so it stays on the web console. A ticket can be taken back by hand
 * (people who may manage the event): a reason, a second question and a fresh code.
 */
export default function AttendeesScreen() {
  const { orgId, eventId, d } = useLocalSearchParams<{
    orgId: string;
    eventId: string;
    d?: string;
  }>();
  const { api, t, language, display } = useApp();
  const event = useEvent(orgId, eventId);
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const [arrived, setArrived] = useState<Arrived>("ALL");
  const [state, setState] = useState<State>({ kind: "loading" });
  const [picked, setPicked] = useState<Attendee | null>(null);
  const canVoid = event.can("events.manage");

  // The search runs when the person stops typing (400 ms), not at every key.
  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim()), 400);
    return () => clearTimeout(timer);
  }, [text]);

  const load = useCallback(
    async (cursor?: string) => {
      try {
        const { data, response } = await api.GET("/v1/orgs/{orgId}/events/{eventId}/attendees", {
          params: {
            path: { orgId, eventId },
            query: {
              limit: 30,
              ...(d ? { occurrenceId: d } : {}),
              ...(query ? { q: query } : {}),
              ...(arrived !== "ALL" ? { checkedIn: arrived === "IN" } : {}),
              ...(cursor ? { cursor } : {}),
            },
          },
        });
        if (!data) return setState({ kind: response.status === 403 ? "forbidden" : "error" });
        setState((old) => ({
          kind: "ready",
          rows: cursor && old.kind === "ready" ? [...old.rows, ...data.items] : data.items,
          next: data.nextCursor,
          matching: data.matching,
          busy: false,
        }));
      } catch {
        setState({ kind: "error" });
      }
    },
    [api, orgId, eventId, d, query, arrived],
  );
  useEffect(() => {
    // The filters changed: start again from the first page.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setState({ kind: "loading" });
    void load();
  }, [load]);

  const title = <Stack.Screen options={{ title: t("events.ops.step.attendees") }} />;
  if (state.kind === "forbidden")
    return (
      <Screen edges={[]}>
        {title}
        <Banner tone="warning">{t("events.app.attendees.forbidden")}</Banner>
      </Screen>
    );

  return (
    <Screen edges={[]}>
      {title}
      <SearchField
        placeholder={t("events.ops.attendees.search")}
        value={text}
        onChangeText={setText}
        clearLabel={t("search.clearField")}
      />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[2] }}>
        {(["ALL", "IN", "NOT"] as const).map((x) => (
          <Chip
            key={x}
            label={t(`events.app.attendees.arrived.${x}` as MessageKey)}
            selected={arrived === x}
            onPress={() => setArrived(x)}
          />
        ))}
      </View>

      {state.kind === "loading" ? <SkeletonRows count={5} /> : null}
      {state.kind === "error" ? (
        <>
          <Banner tone="danger">{t("events.app.attendees.error")}</Banner>
          <Button
            variant="secondary"
            label={t("action.retry")}
            onPress={() => {
              setState({ kind: "loading" });
              void load();
            }}
          />
        </>
      ) : null}
      {state.kind === "ready" && state.rows.length === 0 ? (
        query || arrived !== "ALL" ? (
          <EmptyState
            title={t("events.ops.attendees.empty.title")}
            body={t("events.ops.attendees.empty.body")}
          />
        ) : (
          <EmptyState
            title={t("events.ops.attendees.none.title")}
            body={t("events.ops.attendees.none.body")}
          />
        )
      ) : null}
      {state.kind === "ready" && state.rows.length > 0 ? (
        <View>
          <Text role="bodySmall" tone="muted" numeric>
            {t("events.ops.attendees.count", { count: state.matching })}
          </Text>
          <Rows>
            {state.rows.map((a) => (
              <Row
                key={a.ticketId}
                title={a.holderName ?? t("events.ops.attendees.noName")}
                titleRole="bodyStrong"
                subtitle={[
                  a.serial,
                  localized(a.ticketType, language),
                  // With one date chosen every row has it: say it only across dates.
                  a.startsAt && !d ? whenOf(a.startsAt, display, a.timezone).line : "",
                  a.phone ?? "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
                trailing={
                  <StatusLabel
                    tone={
                      a.status !== "VALID"
                        ? a.status === "REFUNDED" || a.status === "VOID"
                          ? "danger"
                          : "neutral"
                        : a.checkIn === "INSIDE"
                          ? "success"
                          : "neutral"
                    }
                    label={t(
                      a.status === "VALID"
                        ? (`events.ops.checkIn.${a.checkIn}` as MessageKey)
                        : (`events.ops.status.${a.status}` as MessageKey),
                    )}
                  />
                }
                chevron
                onPress={() => setPicked(a)}
                accessibilityLabel={`${a.holderName ?? t("events.ops.attendees.noName")}, ${a.serial}`}
              />
            ))}
          </Rows>
          {state.next ? (
            <View style={{ paddingTop: space[3] }}>
              <Button
                variant="secondary"
                block
                label={t("events.ops.attendees.next")}
                onPress={() => void load(state.next)}
              />
            </View>
          ) : null}
        </View>
      ) : null}

      {picked ? (
        <TicketSheet
          orgId={orgId}
          eventId={eventId}
          attendee={picked}
          canVoid={canVoid}
          onClose={() => setPicked(null)}
          onVoided={() => {
            setPicked(null);
            void load();
          }}
        />
      ) : null}
    </Screen>
  );
}

/**
 * One ticket: who holds it and where it stands, and for people who may manage the event, taking it back (nothing is
 * refunded: a comp or fraud). Two steps: the reason, then the question; and a fresh code.
 */
function TicketSheet({
  orgId,
  eventId,
  attendee,
  canVoid,
  onClose,
  onVoided,
}: {
  orgId: string;
  eventId: string;
  attendee: Attendee;
  canVoid: boolean;
  onClose: () => void;
  onVoided: () => void;
}) {
  const { api, t, language, display } = useApp();
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const guarded = useGuarded(
    async () => {
      const { response, error } = await api.POST(
        "/v1/orgs/{orgId}/events/{eventId}/tickets/{ticketId}/void",
        {
          params: { path: { orgId, eventId, ticketId: attendee.ticketId } },
          body: { reason: reason.trim() },
        },
      );
      if (response.ok) return { ok: true };
      if (stepUpRequired(error)) return { ok: false, stepUp: true };
      return { ok: false, error: problemText(error, t("events.ops.error")) };
    },
    onVoided,
    t("events.ops.stepUp.why"),
  );
  // When, where and by whom the ticket first came in, in the zone of the date's place.
  const first = attendee.firstAdmittedAt
    ? enteredLine(
        {
          at: attendee.firstAdmittedAt,
          gate: attendee.firstAdmittedGate,
          staffName: attendee.firstAdmittedBy,
        },
        t,
        display,
        attendee.timezone,
      )
    : null;

  return (
    <>
      <BottomSheet
        visible={!guarded.needsCode}
        onClose={onClose}
        title={attendee.holderName ?? t("events.ops.attendees.noName")}
        closeLabel={t("mobile.stepUp.close")}
        footer={
          canVoid && attendee.status === "VALID" ? (
            asking ? (
              <>
                <Button
                  block
                  variant="destructive"
                  loading={guarded.busy}
                  label={t("events.ops.void.confirm")}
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
            ) : (
              <Button
                block
                variant="secondary"
                disabled={reason.trim().length < 3}
                label={t("events.ops.void.open")}
                onPress={() => setAsking(true)}
              />
            )
          ) : undefined
        }
      >
        <View style={{ gap: space[2] }}>
          <Text role="body" numeric>
            {[attendee.serial, localized(attendee.ticketType, language)].join(" · ")}
          </Text>
          <Text role="label" tone="muted" numeric>
            {t("events.ops.attendees.order", { number: attendee.orderNumber })}
          </Text>
          {attendee.phone ? (
            <Text role="label" tone="muted" numeric>
              {attendee.phone}
            </Text>
          ) : null}
          {attendee.email ? (
            <Text role="label" tone="muted">
              {attendee.email}
            </Text>
          ) : null}
          <Text role="body">
            {attendee.status === "VALID"
              ? t(`events.ops.checkIn.${attendee.checkIn}` as MessageKey)
              : t(`events.ops.status.${attendee.status}` as MessageKey)}
          </Text>
          {first ? (
            <Text role="label" tone="muted">
              {first}
            </Text>
          ) : null}
          {attendee.voidReason ? (
            <Text role="label" tone="muted">
              {attendee.voidReason}
            </Text>
          ) : null}
        </View>
        {canVoid && attendee.status === "VALID" ? (
          <View style={{ gap: space[3], paddingTop: space[3] }}>
            <Text role="label" tone="muted">
              {t("events.ops.void.help")}
            </Text>
            <TextField
              label={t("events.ops.void.reason")}
              value={reason}
              onChangeText={setReason}
              maxLength={500}
              editable={!asking}
            />
            {asking ? <Banner tone="warning">{t("events.app.void.question")}</Banner> : null}
            {guarded.error ? <Banner tone="danger">{guarded.error}</Banner> : null}
          </View>
        ) : null}
      </BottomSheet>
      {guarded.sheet}
    </>
  );
}
