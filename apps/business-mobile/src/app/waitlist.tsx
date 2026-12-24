import type { Schemas } from "@beavent/api-client";
import {
  Banner,
  EmptyState,
  Row,
  Rows,
  Screen,
  SignInPanel,
  SkeletonRows,
  Text,
  useApp,
} from "@beavent/native";
import { space } from "@beavent/ui";
import { pick, waitlistWhen } from "@beavent/venue";
import { Stack, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";

import { PlaceChips } from "@/components/place-chips";
import { ProblemState } from "@/components/problem-state";
import { useWorkspace } from "@/hooks/use-workspace";
import { whenOf } from "@/lib/when";

type Entry = Schemas["WaitlistEntry"];
type State =
  | { kind: "loading" }
  | { kind: "ready"; entries: Entry[] }
  | { kind: "forbidden" }
  | { kind: "error" }
  | { kind: "offline" };

/**
 * The waitlist of a place (S-15, the business's side): who is waiting for a time, oldest first, and who has a time held
 * for them. Read-only, like the console: the system offers a time to the first matching person when one opens up, so the
 * team has nothing to offer or remove by hand. Needs `calendar.view_all`.
 */
export default function WaitlistScreen() {
  const { api, t, language, display, signedIn } = useApp();
  const [attempt, setAttempt] = useState(0);
  const workspace = useWorkspace(attempt);
  // The answer belongs to the place it was asked for: another place shows the skeleton, never the last place's list.
  const place = workspace.state === "ready" ? workspace.location.id : null;
  const [loaded, setLoaded] = useState<{ place: string; state: State } | null>(null);
  const state: State = loaded && loaded.place === place ? loaded.state : { kind: "loading" };

  useFocusEffect(
    useCallback(() => {
      if (workspace.state !== "ready") return;
      let cancelled = false;
      const done = (next: State) =>
        !cancelled && setLoaded({ place: workspace.location.id, state: next });
      api
        .GET("/v1/orgs/{orgId}/waitlist", {
          params: {
            path: { orgId: workspace.orgId },
            query: { locationId: workspace.location.id },
          },
        })
        .then(({ data, response }) =>
          done(
            data
              ? { kind: "ready", entries: data.items }
              : response.status === 403
                ? { kind: "forbidden" }
                : { kind: "error" },
          ),
        )
        .catch(() => done({ kind: "offline" }));
      return () => {
        cancelled = true;
      };
    }, [api, workspace]),
  );

  const title = <Stack.Screen options={{ title: t("portal.waitlist.title") }} />;
  if (signedIn === false || workspace.state === "signed-out")
    return (
      <Screen edges={[]}>
        {title}
        <SignInPanel />
      </Screen>
    );
  if (workspace.state === "error")
    return (
      <Screen edges={[]}>
        {title}
        <ProblemState
          title={t("error.generic")}
          body={t("mobile.today.errorBody")}
          retryLabel={t("action.retry")}
          onRetry={() => setAttempt((n) => n + 1)}
        />
      </Screen>
    );
  if (workspace.state === "no-businesses")
    return (
      <Screen edges={[]}>
        {title}
        <EmptyState title={t("mobile.schedule.noBusinesses")} />
      </Screen>
    );

  return (
    <Screen edges={[]}>
      {title}
      <Text role="body" tone="muted">
        {t("portal.waitlist.intro")}
      </Text>
      <PlaceChips workspace={workspace} />
      {workspace.state === "loading" || state.kind === "loading" ? (
        <SkeletonRows count={4} />
      ) : state.kind === "forbidden" ? (
        <Banner tone="info">{t("business-app-gaps.waitlist.forbidden")}</Banner>
      ) : state.kind === "error" || state.kind === "offline" ? (
        <ProblemState
          title={t("error.generic")}
          body={state.kind === "offline" ? t("error.offline") : t("mobile.today.errorBody")}
          retryLabel={t("action.retry")}
          onRetry={() => {
            setLoaded(null);
            setAttempt((n) => n + 1);
          }}
        />
      ) : state.entries.length === 0 ? (
        <EmptyState icon="clock" title={t("portal.waitlist.empty")} />
      ) : (
        <View style={{ gap: space[2] }}>
          <Rows>
            {state.entries.map((w) => {
              const offer = w.offer;
              const held = offer ? whenOf(offer.expiresAt, display, w.timezone) : null;
              const offered = offer ? whenOf(offer.start, display, w.timezone) : null;
              const lines = [
                [waitlistWhen(w.days, w.parts, language, t), w.staffName]
                  .filter(Boolean)
                  .join(" · "),
                offered ? t("portal.waitlist.offered", { time: offered.line }) : null,
                held ? t("business-app-gaps.waitlist.heldUntil", { time: held.line }) : null,
              ].filter(Boolean);
              return (
                <Row
                  key={w.id}
                  titleRole="bodyStrong"
                  title={[w.customerName, pick(w.serviceName, language)]
                    .filter(Boolean)
                    .join(" · ")}
                  subtitle={lines.join("\n")}
                />
              );
            })}
          </Rows>
        </View>
      )}
    </Screen>
  );
}
