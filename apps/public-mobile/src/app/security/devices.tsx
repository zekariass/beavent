import type { Schemas } from "@beavent/api-client";
import {
  Banner,
  Button,
  EmptyState,
  Group,
  ListRow,
  Screen,
  Section,
  SkeletonRows,
  Text,
  useApp,
  whenText,
} from "@beavent/native";
import { space } from "@beavent/ui";
import { Stack, useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";

import { ConfirmSheet } from "../../components/account/confirm-sheet";

type Session = Schemas["Session"];
type Target = Session | "others" | null;

/**
 * Where the person is signed in (`GET /v1/me/sessions`): this device first, then the others, each with a way to sign it
 * out (`DELETE /v1/me/sessions/{id}`) behind a confirmation, and one action to sign out every other device.
 */
export default function DevicesScreen() {
  const { api, t, display, signedIn } = useApp();
  const router = useRouter();
  const [sessions, setSessions] = useState<Session[] | "loading" | "error" | "offline">("loading");
  const [target, setTarget] = useState<Target>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const load = useCallback(() => {
    let cancelled = false;
    api
      .GET("/v1/me/sessions")
      .then(({ data }) => {
        if (!cancelled) setSessions(data ? data.items : "error");
      })
      .catch(() => {
        if (!cancelled) setSessions("offline");
      });
    return () => {
      cancelled = true;
    };
  }, [api]);

  useEffect(() => {
    if (!signedIn) return;
    return load();
  }, [signedIn, load]);

  const retry = () => {
    setSessions("loading");
    load();
  };

  const appName = (session: Session) => t(`account.devices.app.${session.clientApp}`);
  // The device's own name when it has one, then the app; without a name the app is the title and is not said twice.
  const detail = (session: Session) =>
    session.deviceLabel ? `${appName(session)}. ${lastUsed(session)}` : lastUsed(session);
  const lastUsed = (session: Session) =>
    t("account.devices.lastUsed", {
      when: whenText(session.lastUsedAt ?? session.createdAt, display),
    });

  async function signOut() {
    if (!target || sessions === "loading" || sessions === "error" || sessions === "offline") return;
    const victims = target === "others" ? sessions.filter((s) => !s.current) : [target];
    setBusy(true);
    setProblem(null);
    try {
      const results = await Promise.all(
        victims.map((s) =>
          api.DELETE("/v1/me/sessions/{sessionId}", { params: { path: { sessionId: s.id } } }),
        ),
      );
      if (results.some((r) => r.error)) {
        setProblem(t("account.devices.actionError"));
        return;
      }
      setTarget(null);
      retry();
    } catch {
      setProblem(t("error.offline"));
    } finally {
      setBusy(false);
    }
  }

  const header = <Stack.Screen options={{ title: t("account.devices.title") }} />;

  if (!signedIn) {
    return (
      <Screen edges={[]}>
        {header}
        <EmptyState
          title={t("account.signedOut.title")}
          body={t("account.signedOut.body")}
          action={{ label: t("nav.signIn"), onPress: () => router.push("/sign-in") }}
        />
      </Screen>
    );
  }
  if (sessions === "loading") {
    return (
      <Screen edges={[]}>
        {header}
        <SkeletonRows count={3} />
      </Screen>
    );
  }
  if (sessions === "error" || sessions === "offline") {
    return (
      <Screen edges={[]}>
        {header}
        <Banner tone={sessions === "offline" ? "warning" : "danger"}>
          {sessions === "offline" ? t("error.offline") : t("account.devices.error")}
        </Banner>
        <Button variant="secondary" label={t("action.retry")} onPress={retry} />
      </Screen>
    );
  }

  const current = sessions.filter((s) => s.current);
  const others = sessions.filter((s) => !s.current);
  return (
    <Screen edges={[]}>
      {header}
      <Text role="body" tone="muted">
        {t("account.devices.intro")}
      </Text>
      {current.length > 0 ? (
        <Section title={t("account.devices.current")}>
          <Group>
            {current.map((s) => (
              <ListRow key={s.id} title={s.deviceLabel ?? appName(s)} subtitle={detail(s)} />
            ))}
          </Group>
        </Section>
      ) : null}
      <Section title={t("account.devices.others")}>
        {others.length === 0 ? (
          <Text role="body" tone="muted">
            {t("account.devices.none")}
          </Text>
        ) : (
          <>
            <Group>
              {others.map((s) => (
                <View key={s.id} style={{ paddingBottom: space[3] }}>
                  <ListRow title={s.deviceLabel ?? appName(s)} subtitle={detail(s)} />
                  <View style={{ alignItems: "flex-start", paddingHorizontal: space[4] }}>
                    <Button
                      variant="secondary"
                      size="sm"
                      label={t("account.devices.signOut")}
                      accessibilityLabel={`${t("account.devices.signOut")}. ${s.deviceLabel ?? appName(s)}`}
                      onPress={() => {
                        setProblem(null);
                        setTarget(s);
                      }}
                    />
                  </View>
                </View>
              ))}
            </Group>
            {others.length > 1 ? (
              <Button
                variant="destructiveTertiary"
                label={t("account.devices.signOutOthers")}
                onPress={() => {
                  setProblem(null);
                  setTarget("others");
                }}
              />
            ) : null}
          </>
        )}
      </Section>

      <ConfirmSheet
        visible={target !== null}
        title={
          target === "others"
            ? t("account.devices.signOutOthersTitle")
            : t("account.devices.signOutTitle")
        }
        body={
          target === "others"
            ? t("account.devices.signOutOthersBody")
            : t("account.devices.signOutBody")
        }
        confirmLabel={t("account.devices.signOut")}
        busy={busy}
        error={problem}
        onConfirm={() => void signOut()}
        onClose={() => setTarget(null)}
      />
    </Screen>
  );
}
