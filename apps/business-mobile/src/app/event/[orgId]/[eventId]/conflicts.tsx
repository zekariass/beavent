import { problemMessage } from "@beavent/i18n";
import type { Schemas } from "@beavent/api-client";
import type { MessageKey } from "@beavent/i18n";
import {
  Banner,
  BottomSheet,
  Button,
  Chip,
  EmptyState,
  Group,
  OptionRow,
  Screen,
  SkeletonRows,
  Text,
  TextField,
  useApp,
  Row,
  Rows,
} from "@beavent/native";
import { space } from "@beavent/ui";
import { Stack, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";

import { useEvent } from "@/access/use-event";
import { whoTail } from "@/door/entered";
import { whenOf } from "@/lib/when";

type Conflict = Schemas["DoorConflict"];
type Decision = "FIRST_STANDS" | "SECOND_STANDS";
type State =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "forbidden" }
  | { kind: "ready"; items: Conflict[] };

/**
 * Double entries (plan 7.3): tickets that two phones both let in without knowing of each other. The person stays inside
 * once and both entries are kept; an event manager records which entry stands and why. It is a record only: it changes no
 * ticket or count (to take the ticket back, use the attendee list). Door staff see the list; deciding needs `events.manage`.
 */
export default function ConflictsScreen() {
  const { orgId, eventId } = useLocalSearchParams<{ orgId: string; eventId: string; d?: string }>();
  const { api, t } = useApp();
  const event = useEvent(orgId, eventId);
  const [tab, setTab] = useState<"OPEN" | "RESOLVED">("OPEN");
  const [state, setState] = useState<State>({ kind: "loading" });
  const [picked, setPicked] = useState<Conflict | null>(null);

  const load = useCallback(
    async (which: "OPEN" | "RESOLVED") => {
      try {
        const { data, response } = await api.GET(
          "/v1/orgs/{orgId}/events/{eventId}/door/conflicts",
          { params: { path: { orgId, eventId }, query: { state: which } } },
        );
        setState(
          data
            ? { kind: "ready", items: data.items }
            : { kind: response.status === 403 ? "forbidden" : "error" },
        );
      } catch {
        setState({ kind: "error" });
      }
    },
    [api, orgId, eventId],
  );
  useFocusEffect(
    useCallback(() => {
      void load(tab);
    }, [load, tab]),
  );

  const title = <Stack.Screen options={{ title: t("door.conflicts.screen.title") }} />;
  return (
    <Screen edges={[]}>
      {title}
      <View style={{ flexDirection: "row", gap: space[2] }}>
        {(["OPEN", "RESOLVED"] as const).map((x) => (
          <Chip
            key={x}
            label={t(`door.conflicts.screen.tab.${x}` as MessageKey)}
            selected={tab === x}
            onPress={() => {
              setTab(x);
              setState({ kind: "loading" });
            }}
          />
        ))}
      </View>
      {state.kind === "loading" ? <SkeletonRows count={3} /> : null}
      {state.kind === "forbidden" ? (
        <Banner tone="warning">{t("door.conflicts.screen.forbidden")}</Banner>
      ) : null}
      {state.kind === "error" ? (
        <>
          <Banner tone="danger">{t("door.conflicts.screen.error")}</Banner>
          <Button
            variant="secondary"
            label={t("action.retry")}
            onPress={() => {
              setState({ kind: "loading" });
              void load(tab);
            }}
          />
        </>
      ) : null}
      {state.kind === "ready" && state.items.length === 0 ? (
        <EmptyState
          title={t(`door.conflicts.screen.empty.${tab}.title` as MessageKey)}
          body={t(`door.conflicts.screen.empty.${tab}.body` as MessageKey)}
        />
      ) : null}
      {state.kind === "ready" && state.items.length > 0 ? (
        <Rows>
          {state.items.map((c) => (
            <ConflictLine key={c.id} conflict={c} onPress={() => setPicked(c)} />
          ))}
        </Rows>
      ) : null}
      {picked ? (
        <DecideSheet
          orgId={orgId}
          eventId={eventId}
          conflict={picked}
          canDecide={event.can("events.manage", picked.occurrenceId)}
          onClose={() => setPicked(null)}
          onDecided={() => {
            setPicked(null);
            void load(tab);
          }}
        />
      ) : null}
    </Screen>
  );
}

function ConflictLine({ conflict: c, onPress }: { conflict: Conflict; onPress: () => void }) {
  const { t, display } = useApp();
  const time = (iso: string) => whenOf(iso, display, c.timezone).time.primary;
  const decided = c.resolution
    ? t("door.conflicts.decided", {
        decision: t(`door.conflicts.decision.${c.resolution.decision}` as MessageKey),
        name: c.resolution.resolvedByName,
      })
    : null;
  return (
    <Row
      titleRole="bodyStrong"
      chevron
      title={`${c.serial}${c.holderName ? ` · ${c.holderName}` : ""}`}
      subtitle={[
        t("door.conflicts.screen.first", {
          device: c.first.deviceName,
          time: time(c.first.scannedAt),
        }),
        whoTail(c.first, t),
        t("door.conflicts.screen.second", {
          device: c.second.deviceName,
          time: time(c.second.scannedAt),
        }),
        whoTail(c.second, t),
        decided ?? "",
      ]
        .filter(Boolean)
        .join("\n")}
      onPress={onPress}
    />
  );
}

/** One double entry: the two entries, and for an event manager the decision with its reason. */
function DecideSheet({
  orgId,
  eventId,
  conflict: c,
  canDecide,
  onClose,
  onDecided,
}: {
  orgId: string;
  eventId: string;
  conflict: Conflict;
  canDecide: boolean;
  onClose: () => void;
  onDecided: () => void;
}) {
  const { api, t, display, language } = useApp();
  const [decision, setDecision] = useState<Decision | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const time = (iso: string) => whenOf(iso, display, c.timezone).time.primary;
  const open = !c.resolution;

  async function save() {
    if (!decision) return;
    setBusy(true);
    setError(null);
    try {
      const {
        data,
        response,
        error: problem,
      } = await api.POST("/v1/orgs/{orgId}/events/{eventId}/door/conflicts/{conflictId}/resolve", {
        params: { path: { orgId, eventId, conflictId: c.id } },
        body: { decision, note: note.trim() },
      });
      if (data) return onDecided();
      setError(
        response.status === 409
          ? t("door.conflicts.sheet.decidedOther")
          : problemMessage(problem, t, { language, fallback: t("door.conflicts.sheet.error") }),
      );
    } catch {
      setError(t("error.offline"));
    }
    setBusy(false);
  }

  return (
    <BottomSheet
      visible
      onClose={onClose}
      title={`${t("door.conflicts.sheet.title")} · ${c.serial}`}
      closeLabel={t("mobile.stepUp.close")}
      footer={
        open && canDecide ? (
          <Button
            block
            loading={busy}
            disabled={!decision || note.trim().length < 3}
            label={t("door.conflicts.sheet.save")}
            onPress={() => void save()}
          />
        ) : undefined
      }
    >
      <View style={{ gap: space[3] }}>
        <Text role="body">{t("door.conflicts.sheet.body")}</Text>
        {c.resolution ? (
          <View style={{ gap: space[1] }}>
            <Text role="bodyStrong">
              {t(`door.conflicts.decision.${c.resolution.decision}` as MessageKey)}
            </Text>
            <Text role="label" tone="muted">
              {c.resolution.note}
            </Text>
            <Text role="caption" tone="muted">
              {c.resolution.resolvedByName}
            </Text>
          </View>
        ) : canDecide ? (
          <>
            <Group>
              <OptionRow
                title={t("door.conflicts.sheet.first", {
                  device: c.first.deviceName,
                  time: time(c.first.scannedAt),
                })}
                subtitle={whoTail(c.first, t) || undefined}
                selected={decision === "FIRST_STANDS"}
                onPress={() => setDecision("FIRST_STANDS")}
              />
              <OptionRow
                title={t("door.conflicts.sheet.second", {
                  device: c.second.deviceName,
                  time: time(c.second.scannedAt),
                })}
                subtitle={whoTail(c.second, t) || undefined}
                selected={decision === "SECOND_STANDS"}
                onPress={() => setDecision("SECOND_STANDS")}
              />
            </Group>
            <TextField
              label={t("door.conflicts.sheet.note")}
              value={note}
              onChangeText={setNote}
              maxLength={500}
            />
          </>
        ) : (
          <Banner tone="info">{t("door.conflicts.sheet.askManager")}</Banner>
        )}
        {error ? <Banner tone="danger">{error}</Banner> : null}
      </View>
    </BottomSheet>
  );
}
