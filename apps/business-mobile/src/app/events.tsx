import type { Schemas } from "@beavent/api-client";
import type { MessageKey } from "@beavent/i18n";
import {
  Banner,
  Button,
  Chip,
  EmptyState,
  Screen,
  SignInPanel,
  SkeletonRows,
  useApp,
  Row as EventRow,
  Rows,
} from "@beavent/native";
import { space } from "@beavent/ui";
import { Stack, useFocusEffect, useRouter } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { View } from "react-native";

import { useAccess } from "@/access/provider";
import { whenOf } from "@/lib/when";

type Row = Schemas["EventRow"];
const TABS = ["UPCOMING", "DRAFTS", "PAST"] as const;
type Tab = (typeof TABS)[number];
type State =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "ready"; rows: Row[]; next: string | undefined };

/**
 * The organizer's events (P-20 on the phone): Upcoming, Drafts and Past, each row with its next date and state; a row
 * opens the event's screen. Needs `events.manage` for the business (the first one that grants it until the app has a
 * business switcher, which then chooses here).
 */
export default function EventsScreen() {
  const { api, t, display, signedIn } = useApp();
  const router = useRouter();
  const { value } = useAccess();
  const [tab, setTab] = useState<Tab>("UPCOMING");
  const [state, setState] = useState<State>({ kind: "loading" });
  const managed = useMemo(
    () =>
      value.state === "ready"
        ? value.access.memberships.filter(
            (m) => m.isOwner || m.permissions.includes("events.manage"),
          )
        : [],
    [value],
  );
  const [chosen, setChosen] = useState<string | undefined>();
  const org = managed.find((m) => m.orgId === chosen) ?? managed[0];
  const orgId = org?.orgId;

  const load = useCallback(
    async (which: Tab, cursor?: string) => {
      if (!orgId) return;
      try {
        const { data } = await api.GET("/v1/orgs/{orgId}/events", {
          params: {
            path: { orgId },
            query: { tab: which, limit: 20, ...(cursor ? { cursor } : {}) },
          },
        });
        if (!data) return setState({ kind: "error" });
        setState((old) => ({
          kind: "ready",
          rows: cursor && old.kind === "ready" ? [...old.rows, ...data.items] : data.items,
          next: data.nextCursor,
        }));
      } catch {
        setState({ kind: "error" });
      }
    },
    [api, orgId],
  );
  useFocusEffect(
    useCallback(() => {
      void load(tab);
    }, [load, tab]),
  );

  const title = <Stack.Screen options={{ title: t("events.app.title") }} />;
  if (signedIn === false)
    return (
      <Screen edges={[]}>
        {title}
        <SignInPanel />
      </Screen>
    );
  if (value.state === "loading")
    return (
      <Screen edges={[]}>
        {title}
        <SkeletonRows count={4} />
      </Screen>
    );
  if (!org)
    return (
      <Screen edges={[]}>
        {title}
        <Banner tone="warning">{t("events.app.noAccess")}</Banner>
      </Screen>
    );

  return (
    <Screen edges={[]}>
      {title}
      {managed.length > 1 ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[2] }}>
          {managed.map((m) => (
            <Chip
              key={m.orgId}
              label={m.orgName}
              selected={m.orgId === org.orgId}
              onPress={() => {
                setChosen(m.orgId);
                setState({ kind: "loading" });
              }}
            />
          ))}
        </View>
      ) : null}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[2] }}>
        {TABS.map((x) => (
          <Chip
            key={x}
            label={t(`events.app.tab.${x}` as MessageKey)}
            selected={tab === x}
            onPress={() => {
              setTab(x);
              setState({ kind: "loading" });
            }}
          />
        ))}
      </View>

      {state.kind === "loading" ? <SkeletonRows count={4} /> : null}
      {state.kind === "error" ? (
        <>
          <Banner tone="danger">{t("events.app.error")}</Banner>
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
      {state.kind === "ready" && state.rows.length === 0 ? (
        <EmptyState
          title={t(`events.app.empty.${tab}.title` as MessageKey)}
          body={t(`events.app.empty.${tab}.body` as MessageKey)}
        />
      ) : null}
      {state.kind === "ready" && state.rows.length > 0 ? (
        <View>
          <Rows>
            {state.rows.map((r) => {
              const when = r.nextStartsAt ? whenOf(r.nextStartsAt, display, r.timezone) : null;
              return (
                <EventRow
                  key={r.id}
                  title={r.title || t("door.mine.untitled")}
                  titleRole="bodyStrong"
                  subtitle={[
                    when?.line,
                    [when?.secondLine, t(`portal.events.status.${r.status}` as MessageKey)]
                      .filter(Boolean)
                      .join(" · "),
                  ]
                    .filter(Boolean)
                    .join("\n")}
                  chevron
                  onPress={() => router.push(`/event/${org.orgId}/${r.id}`)}
                />
              );
            })}
          </Rows>
          {state.next ? (
            <View style={{ paddingTop: space[3] }}>
              <Button
                variant="secondary"
                block
                label={t("events.app.more")}
                onPress={() => void load(tab, state.next)}
              />
            </View>
          ) : null}
        </View>
      ) : null}
    </Screen>
  );
}
