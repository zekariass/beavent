import { localized } from "@beavent/i18n";
import {
  Banner,
  Button,
  EmptyState,
  IconButton,
  Screen,
  SignInPanel,
  SkeletonRows,
  Text,
  TextField,
  useApp,
} from "@beavent/native";
import { space } from "@beavent/ui";
import { Stack, useRouter } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { View } from "react-native";

import { failureCopy, outcomeCopy, type ResultCopy } from "@/components/door/result-copy";
import { ResultPanel } from "@/components/door/result-panel";
import { ConnectionLine } from "@/components/door/status";
import { Row, Rows } from "@/components/rows";
import { normalizeSerial } from "@/door/manifest";
import { useDoor, useDoorEngine } from "@/door/provider";
import type { DoorTicketHit } from "@/door/types";

type Search =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "hits"; query: string; hits: DoorTicketHit[] }
  | { kind: "error"; reason: "failed" | "noAccess" | "limit" | "offline" };

/**
 * Find a ticket by hand (B-3): by serial (works offline, from the manifest) or by name and phone (needs a connection
 * and the staff member's own sign-in; the device credential cannot call that search). A ticket found is checked in
 * through the same path as a scan, so the result panel and the record are the same.
 */
export default function LookupScreen() {
  const { t, api, signedIn, language, display, colors } = useApp();
  const router = useRouter();
  const engine = useDoorEngine();
  const door = useDoor();
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState<Search>({ kind: "idle" });
  const [shown, setShown] = useState<ResultCopy | null>(null);
  const org = useRef<string | null>(null);
  const eventId = door.event?.id;
  const serial = normalizeSerial(query);
  const known = serial ? engine.findOffline(serial) : null;

  const run = useCallback(
    async (text: string) => {
      const q = text.trim();
      if (q.length < 2 || !eventId) return;
      if (normalizeSerial(q)) return; // a serial needs no search: the row below checks it in
      setSearch({ kind: "loading" });
      try {
        const { data: me } = await api.GET("/v1/me");
        const orgs = me?.memberships.map((m) => m.orgId) ?? [];
        // The device knows its event, not its organization: ask the ones this person belongs to.
        for (const orgId of org.current ? [org.current] : orgs) {
          const { data, response } = await api.GET(
            "/v1/orgs/{orgId}/events/{eventId}/door/tickets",
            {
              params: { path: { orgId, eventId }, query: { q } },
            },
          );
          if (data) {
            org.current = orgId;
            setSearch({ kind: "hits", query: q, hits: data.items });
            return;
          }
          if (response.status === 429) return setSearch({ kind: "error", reason: "limit" });
          if (response.status === 403) {
            setSearch({ kind: "error", reason: "noAccess" });
            continue;
          }
          if (response.status !== 404) return setSearch({ kind: "error", reason: "failed" });
        }
        setSearch((now) => (now.kind === "loading" ? { kind: "error", reason: "noAccess" } : now));
      } catch {
        setSearch({ kind: "error", reason: "offline" });
      }
    },
    [api, eventId],
  );

  async function checkIn(serialText: string) {
    const attempt = await engine.scan({ serial: serialText });
    setShown(
      attempt.ok
        ? outcomeCopy(attempt.outcome, { t, language, display, occurrence: door.occurrence })
        : failureCopy(attempt.failure, t),
    );
  }

  const next = useCallback(() => {
    setShown(null);
    // The list shows who is inside now.
    if (search.kind === "hits") void run(search.query);
  }, [run, search]);

  const needsSignIn = signedIn === false && !serial && query.trim().length >= 2;
  const admission = (hit: DoorTicketHit) =>
    hit.status !== "VALID"
      ? t(`door.status.${hit.status}` as "door.status.VOID")
      : t(
          hit.admission === "INSIDE"
            ? "door.admission.inside"
            : hit.admission === "OUTSIDE"
              ? "door.admission.outside"
              : "door.admission.none",
        );

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <Stack.Screen
        options={{
          title: t("door.lookup.title"),
          headerBackVisible: false,
          headerRight: () => (
            <IconButton icon="close" label={t("booking.close")} onPress={() => router.back()} />
          ),
        }}
      />
      <Screen edges={[]}>
        <TextField
          label={t("door.lookup.placeholder")}
          helper={t("door.lookup.help")}
          value={query}
          onChangeText={(text) => {
            setQuery(text);
            if (search.kind !== "loading") setSearch({ kind: "idle" });
          }}
          onSubmitEditing={() => void run(query)}
          returnKeyType="search"
          autoCapitalize="none"
          autoCorrect={false}
          autoFocus
        />

        {serial ? (
          <Rows>
            <Row
              title={t("door.lookup.serial", { serial })}
              subtitle={
                known
                  ? `${t(
                      known.status === "VALID"
                        ? known.admission?.state === "INSIDE"
                          ? "door.admission.inside"
                          : known.admission?.state === "OUTSIDE"
                            ? "door.admission.outside"
                            : "door.admission.none"
                        : (`door.status.${known.status}` as "door.status.VOID"),
                    )}`
                  : t("door.lookup.serialAction")
              }
              trailing={
                <Button
                  size="sm"
                  variant="secondary"
                  label={t("door.lookup.checkIn")}
                  accessibilityLabel={`${t("door.lookup.serial", { serial })}, ${t("door.lookup.checkIn")}`}
                  onPress={() => void checkIn(serial)}
                />
              }
            />
          </Rows>
        ) : query.trim().length < 2 ? null : needsSignIn ? (
          <View style={{ gap: space[4] }}>
            <Banner tone="info">{t("door.lookup.signIn")}</Banner>
            <SignInPanel />
          </View>
        ) : search.kind === "loading" ? (
          <SkeletonRows count={3} />
        ) : search.kind === "error" ? (
          <EmptyState
            icon={search.reason === "offline" ? "wifiOff" : "warning"}
            title={t(
              search.reason === "noAccess"
                ? "door.lookup.noAccess"
                : search.reason === "limit"
                  ? "door.lookup.limit"
                  : search.reason === "offline"
                    ? "door.lookup.offline"
                    : "door.lookup.error",
            )}
            action={
              search.reason === "noAccess"
                ? undefined
                : { label: t("door.sync.retry"), onPress: () => void run(query) }
            }
          />
        ) : search.kind === "hits" ? (
          search.hits.length === 0 ? (
            <EmptyState icon="search" title={t("door.lookup.empty", { query: search.query })} />
          ) : (
            <Rows>
              {search.hits.map((hit) => (
                <Row
                  key={hit.ticketId}
                  title={t("door.lookup.serial", { serial: hit.serial })}
                  subtitle={[
                    hit.holderName ?? t("door.lookup.noName"),
                    localized(hit.ticketType, language),
                    hit.phoneHint ? t("door.lookup.phone", { hint: hit.phoneHint }) : "",
                    admission(hit),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  trailing={
                    hit.status === "VALID" && hit.admission !== "INSIDE" ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        label={t("door.lookup.checkIn")}
                        accessibilityLabel={`${hit.holderName ?? hit.serial}, ${admission(hit)}, ${t("door.lookup.checkIn")}`}
                        onPress={() => void checkIn(hit.serial)}
                      />
                    ) : undefined
                  }
                />
              ))}
            </Rows>
          )
        ) : null}
        <Text role="bodySmall" tone="muted">
          {t("door.lookup.footnote")}
        </Text>
        <ConnectionLine />
      </Screen>
      {shown ? <ResultPanel copy={shown} nextLabel={t("door.scan.next")} onNext={next} /> : null}
    </View>
  );
}
