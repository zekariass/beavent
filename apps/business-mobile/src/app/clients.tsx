import type { Schemas } from "@beavent/api-client";
import { defaultDisplayPreferences, formatDualDate } from "@beavent/calendar";
import {
  Banner,
  Button,
  EmptyState,
  IconButton,
  Row,
  Rows,
  Screen,
  SearchField,
  SignInPanel,
  SkeletonRows,
  Text,
  useApp,
} from "@beavent/native";
import { space } from "@beavent/ui";
import { calendarLanguage, dualInline } from "@beavent/venue";
import { Stack, useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";

import { ProblemState } from "@/components/problem-state";
import { useWorkspace } from "@/hooks/use-workspace";

type Summary = Schemas["ClientSummary"];
type State =
  | { kind: "loading" }
  | { kind: "ready"; items: Summary[]; next: string | null }
  | { kind: "forbidden" }
  | { kind: "error" }
  | { kind: "offline" };

/** A search starts this long after the last keystroke. */
const SEARCH_DELAY_MS = 350;
const PAGE = 50;

/**
 * Clients (P-13 on the phone): everyone the business serves, by name; search by name or by at least four digits of the
 * phone number (the server's rule); a row opens the client; "Add client" adds one by hand. Needs `customers.view`;
 * phone numbers show only to roles that hold `customers.contact_details` (the server leaves them out otherwise).
 */
export default function ClientsScreen() {
  const { api, t, language, display, signedIn } = useApp();
  const router = useRouter();
  const [attempt, setAttempt] = useState(0);
  const workspace = useWorkspace(attempt);
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const [state, setState] = useState<State>({ kind: "loading" });
  const [more, setMore] = useState<"idle" | "busy" | "failed">("idle");
  const [reload, setReload] = useState(0);

  // The words typed settle before they are asked for.
  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [text]);

  const orgId = workspace.state === "ready" ? workspace.orgId : null;
  // Asked again whenever the screen is shown (a client added on the next screen is in the list) and for new words.
  useFocusEffect(
    useCallback(() => {
      if (!orgId) return;
      void reload; // `reload` asks again after a failed load
      let cancelled = false;
      api
        .GET("/v1/orgs/{orgId}/customers", {
          params: { path: { orgId }, query: { q: query || undefined, limit: PAGE } },
        })
        .then(({ data, response }) => {
          if (cancelled) return;
          setMore("idle");
          setState(
            data
              ? { kind: "ready", items: data.items, next: data.nextCursor ?? null }
              : response.status === 403
                ? { kind: "forbidden" }
                : { kind: "error" },
          );
        })
        .catch(() => !cancelled && setState({ kind: "offline" }));
      return () => {
        cancelled = true;
      };
    }, [api, orgId, query, reload]),
  );

  const showMore = () => {
    if (!orgId || state.kind !== "ready" || !state.next) return;
    setMore("busy");
    api
      .GET("/v1/orgs/{orgId}/customers", {
        params: { path: { orgId }, query: { limit: PAGE, cursor: state.next } },
      })
      .then(({ data }) => {
        if (!data) return setMore("failed");
        setMore("idle");
        setState((s) =>
          s.kind === "ready"
            ? {
                kind: "ready",
                items: [
                  ...s.items,
                  ...data.items.filter((n) => !s.items.some((i) => i.id === n.id)),
                ],
                next: data.nextCursor ?? null,
              }
            : s,
        );
      })
      .catch(() => setMore("failed"));
  };

  const zone = workspace.state === "ready" ? workspace.location.timezone : undefined;
  const prefs = {
    ...defaultDisplayPreferences(calendarLanguage(language), zone),
    calendar: display.calendar,
  };
  const lastVisit = (c: Summary) =>
    c.lastVisitAt
      ? t("business-app-gaps.clients.lastVisit", {
          date: dualInline(formatDualDate(c.lastVisitAt, prefs)),
        })
      : t("portal.clients.never");

  const add = () => router.push("/client/new");
  const header = (
    <Stack.Screen
      options={{
        title: t("portal.clients.title"),
        headerRight: () =>
          signedIn && state.kind !== "forbidden" ? (
            <IconButton icon="plus" label={t("portal.clients.add")} onPress={add} />
          ) : null,
      }}
    />
  );

  if (signedIn === false || workspace.state === "signed-out")
    return (
      <Screen edges={[]}>
        {header}
        <SignInPanel />
      </Screen>
    );
  if (workspace.state === "error")
    return (
      <Screen edges={[]}>
        {header}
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
        {header}
        <EmptyState title={t("mobile.schedule.noBusinesses")} />
      </Screen>
    );

  return (
    <Screen edges={[]}>
      {header}
      <SearchField
        placeholder={t("portal.clients.search")}
        value={text}
        onChangeText={setText}
        onSubmit={() => setQuery(text.trim())}
        clearLabel={t("search.clearField")}
      />
      {workspace.state === "loading" || state.kind === "loading" ? (
        <SkeletonRows count={6} />
      ) : state.kind === "forbidden" ? (
        <Banner tone="info">{t("business-app-gaps.clients.forbidden")}</Banner>
      ) : state.kind === "error" || state.kind === "offline" ? (
        <ProblemState
          title={t("error.generic")}
          body={state.kind === "offline" ? t("error.offline") : t("mobile.today.errorBody")}
          retryLabel={t("action.retry")}
          onRetry={() => {
            setState({ kind: "loading" });
            setReload((n) => n + 1);
          }}
        />
      ) : state.items.length === 0 ? (
        <EmptyState
          icon="users"
          title={query ? t("portal.clients.noMatch", { q: query }) : t("portal.clients.empty")}
          {...(query
            ? {}
            : {
                action: {
                  label: t("portal.clients.add"),
                  variant: "primary" as const,
                  onPress: add,
                },
              })}
        />
      ) : (
        <View style={{ gap: space[3] }}>
          <Rows>
            {state.items.map((c) => (
              <Row
                key={c.id}
                titleRole="bodyStrong"
                title={c.name}
                subtitle={[c.phone, lastVisit(c)].filter(Boolean).join(" · ")}
                trailing={
                  c.alerts > 0 ? (
                    <Text role="caption" tone="warning">
                      {t("portal.clients.hasAlert")}
                    </Text>
                  ) : undefined
                }
                chevron
                onPress={() => router.push(`/client/${c.id}`)}
              />
            ))}
          </Rows>
          {more === "failed" ? (
            <Text role="label" tone="danger" accessibilityLiveRegion="polite">
              {t("inbox.actionError")}
            </Text>
          ) : null}
          {state.next ? (
            <View style={{ flexDirection: "row" }}>
              <Button
                variant="secondary"
                label={t("portal.clients.more")}
                loading={more === "busy"}
                onPress={showMore}
              />
            </View>
          ) : null}
        </View>
      )}
    </Screen>
  );
}
