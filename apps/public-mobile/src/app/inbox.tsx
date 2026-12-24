import {
  Button,
  EmptyState,
  Screen,
  Section,
  SkeletonRows,
  Text,
  useApp,
  useToast,
} from "@beavent/native";
import { size, space } from "@beavent/ui";
import { inboxAppRoute, inboxTime, type InboxItem, type InboxPage } from "@beavent/venue";
import { Stack, useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { setBadge } from "../lib/push";

type Loaded = { items: InboxItem[]; cursor?: string; unread: number };

/**
 * Inbox (plan 8.4): every message the person was sent, newest first. Unread ones carry a dot, bold title and the
 * word "Unread" for screen readers; opening one marks it read and goes to what it is about; each can be removed.
 * Changes apply at once and are undone with a line saying so when the server refuses.
 */
export default function InboxScreen() {
  const { api, t, language, signedIn, colors } = useApp();
  const router = useRouter();
  const toast = useToast();
  const [data, setData] = useState<Loaded | null | "error" | "offline">(null);
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const lang = language === "am" ? "am" : "en";

  // Asked again whenever the screen is shown, so a message that arrived meanwhile is there.
  useFocusEffect(
    useCallback(() => {
      if (!signedIn) return;
      void reload; // `reload` asks again after a failed load
      let cancelled = false;
      api
        .GET("/v1/me/inbox", { params: { query: { language: lang } } })
        .then(({ data: page }) => {
          if (cancelled) return;
          setData(
            page ? { items: page.items, cursor: page.nextCursor, unread: page.unread } : "error",
          );
        })
        .catch(() => !cancelled && setData("offline"));
      return () => {
        cancelled = true;
      };
    }, [api, signedIn, lang, reload]),
  );

  const loaded = data !== null && data !== "error" && data !== "offline" ? data : null;
  // The number on the app icon follows what the person has read here.
  const unreadNow = loaded?.unread;
  useEffect(() => {
    if (unreadNow !== undefined) void setBadge(unreadNow);
  }, [unreadNow]);
  const change = (patch: (d: Loaded) => Loaded) =>
    setData((d) => (d && d !== "error" && d !== "offline" ? patch(d) : d));
  const failed = (before: Loaded) => {
    setData(before);
    setMessage(t("inbox.actionError"));
  };

  const markRead = (item: InboxItem) => {
    if (item.read || !loaded) return;
    const before = loaded;
    change((d) => ({
      ...d,
      unread: Math.max(0, d.unread - 1),
      items: d.items.map((i) => (i.id === item.id ? { ...i, read: true } : i)),
    }));
    void api
      .POST("/v1/me/inbox/{itemId}/read", { params: { path: { itemId: item.id } } })
      .then(({ response }) => !response.ok && failed(before))
      .catch(() => failed(before));
  };

  const open = (item: InboxItem) => {
    markRead(item);
    const route = inboxAppRoute(item.target);
    if (route) router.push(route as never);
  };

  const readAll = () => {
    if (!loaded) return;
    const before = loaded;
    setMessage(null);
    change((d) => ({ ...d, unread: 0, items: d.items.map((i) => ({ ...i, read: true })) }));
    void api
      .POST("/v1/me/inbox/read-all")
      .then(({ response }) => (response.ok ? toast.show(t("inbox.allRead")) : failed(before)))
      .catch(() => failed(before));
  };

  const dismiss = (item: InboxItem) => {
    if (!loaded) return;
    const before = loaded;
    setMessage(null);
    change((d) => ({
      ...d,
      unread: item.read ? d.unread : Math.max(0, d.unread - 1),
      items: d.items.filter((i) => i.id !== item.id),
    }));
    void api
      .DELETE("/v1/me/inbox/{itemId}", { params: { path: { itemId: item.id } } })
      .then(({ response }) =>
        response.ok || response.status === 404 ? toast.show(t("inbox.removed")) : failed(before),
      )
      .catch(() => failed(before));
  };

  const more = () => {
    if (!loaded?.cursor || busy) return;
    setBusy(true);
    setMessage(null);
    api
      .GET("/v1/me/inbox", { params: { query: { language: lang, cursor: loaded.cursor } } })
      .then(({ data: page }: { data?: InboxPage }) => {
        if (!page) return setMessage(t("inbox.actionError"));
        change((d) => ({
          ...d,
          cursor: page.nextCursor,
          items: [...d.items, ...page.items.filter((n) => !d.items.some((i) => i.id === n.id))],
        }));
      })
      .catch(() => setMessage(t("inbox.actionError")))
      .finally(() => setBusy(false));
  };

  return (
    <Screen edges={[]}>
      <Stack.Screen options={{ title: t("inbox.title") }} />
      {!signedIn ? (
        <EmptyState
          title={t("inbox.title")}
          body={t("inbox.signedOut")}
          action={{
            label: t("nav.signIn"),
            variant: "primary",
            onPress: () => router.push("/sign-in"),
          }}
        />
      ) : data === null ? (
        <SkeletonRows count={4} />
      ) : data === "error" || data === "offline" ? (
        <EmptyState
          title={t("inbox.error.title")}
          body={data === "offline" ? t("error.offline") : t("inbox.error.body")}
          action={{
            label: t("action.retry"),
            onPress: () => {
              setData(null);
              setReload((n) => n + 1);
            },
          }}
        />
      ) : data.items.length === 0 && !data.cursor ? (
        <EmptyState title={t("inbox.empty.title")} body={t("inbox.empty.body")} />
      ) : (
        <Section
          action={data.unread > 0 ? { label: t("inbox.markAllRead"), onPress: readAll } : undefined}
        >
          <View>
            {data.items.map((item) => {
              const time = inboxTime(item.receivedAt, language);
              return (
                <View
                  key={item.id}
                  style={{
                    borderBottomWidth: StyleSheet.hairlineWidth,
                    borderBottomColor: colors.border,
                    paddingVertical: space[3],
                    gap: space[1],
                  }}
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${item.read ? "" : `${t("inbox.unread")}: `}${item.title}. ${time.primary}`}
                    onPress={() => open(item)}
                    style={{ flexDirection: "row", gap: space[3], minHeight: size.touchTarget }}
                  >
                    <View
                      style={{
                        width: space[2] + 2,
                        height: space[2] + 2,
                        borderRadius: space[2],
                        marginTop: space[2],
                        backgroundColor: item.read ? "transparent" : colors.primary,
                      }}
                    />
                    <View style={{ flex: 1, gap: space[1] }}>
                      <Text role={item.read ? "body" : "bodyStrong"}>{item.title}</Text>
                      {item.body ? (
                        <Text role="body" tone="muted" numberOfLines={4}>
                          {item.body}
                        </Text>
                      ) : null}
                      <Text role="caption" tone="muted" numeric>
                        {time.primary} · {time.secondary}
                      </Text>
                    </View>
                  </Pressable>
                  <View style={{ alignItems: "flex-start", marginStart: space[2] + 2 + space[3] }}>
                    <Button
                      flush
                      variant="tertiary"
                      size="sm"
                      label={t("inbox.dismiss")}
                      accessibilityLabel={t("inbox.dismissLabel")}
                      onPress={() => dismiss(item)}
                    />
                  </View>
                </View>
              );
            })}
          </View>
          {message ? (
            <Text role="label" tone="danger" accessibilityLiveRegion="polite">
              {message}
            </Text>
          ) : null}
          {data.cursor ? (
            <View style={{ flexDirection: "row" }}>
              <Button
                variant="secondary"
                label={t("inbox.loadMore")}
                loading={busy}
                onPress={more}
              />
            </View>
          ) : null}
        </Section>
      )}
    </Screen>
  );
}
