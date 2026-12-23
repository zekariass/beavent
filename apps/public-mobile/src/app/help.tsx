import {
  Banner,
  BottomSheet,
  EmptyState,
  ListRow,
  Screen,
  Section,
  SkeletonRows,
  Text,
  useApp,
} from "@beavent/native";
import { space } from "@beavent/ui";
import { calendarLanguage } from "@beavent/venue";
import { Stack } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Linking, View } from "react-native";

import { MARKET } from "../lib/places";
import {
  hoursLines,
  isOpenNow,
  outOfHoursText,
  parseWindow,
  type SupportInfo,
} from "../lib/support";

type Load =
  { status: "loading" } | { status: "error" | "offline" } | { status: "ready"; info: SupportInfo };

const QUESTIONS = ["refund", "unconfirmed", "give", "phone"] as const;

/**
 * Help (M-AC-12): how to reach support — phone, message — with the market's hours in both clocks and, when support is
 * closed, the market's own sentence in the person's language; then short answers to the four questions people ask most.
 * Public: no sign-in. States: loading, error with retry, offline, nothing to call, closed.
 */
export default function HelpScreen() {
  const { api, t, language, display } = useApp();
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [question, setQuestion] = useState<(typeof QUESTIONS)[number] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const fetchInfo = useCallback(() => {
    let cancelled = false;
    api
      .GET("/v1/public/support", { params: { query: { market: MARKET.code } } })
      .then(({ data }) => {
        if (!cancelled) setLoad(data ? { status: "ready", info: data } : { status: "error" });
      })
      .catch(() => !cancelled && setLoad({ status: "offline" }));
    return () => {
      cancelled = true;
    };
  }, [api]);
  useEffect(() => fetchInfo(), [fetchInfo]);

  const retry = () => {
    setLoad({ status: "loading" });
    fetchInfo();
  };
  const open = async (url: string) => {
    setProblem(null);
    try {
      await Linking.openURL(url);
    } catch {
      setProblem(t("help.openError"));
    }
  };

  const calendar = calendarLanguage(language);
  const info = load.status === "ready" ? load.info : null;
  const window = info ? parseWindow(info.hours, info.days) : null;
  const lines = window ? hoursLines(window, calendar, display.timeConvention) : null;
  const closed = info && window ? !isOpenNow(window, info.timezone, new Date()) : false;
  const message = info && closed ? outOfHoursText(info, language) : null;

  return (
    <Screen edges={[]}>
      <Stack.Screen options={{ title: t("help.title") }} />
      {load.status === "loading" ? (
        <SkeletonRows count={4} />
      ) : !info ? (
        <EmptyState
          title={t("help.error")}
          body={load.status === "offline" ? t("error.offline") : undefined}
          action={{ label: t("action.retry"), onPress: retry }}
        />
      ) : (
        <>
          <Section title={t("help.talk")}>
            {lines ? (
              <View style={{ gap: space[1] }}>
                <Text role="bodySmall" tone="muted" numeric>
                  {lines.primary} · {lines.secondary}
                </Text>
              </View>
            ) : null}
            {closed ? <Banner tone="info">{message ?? t("help.closed")}</Banner> : null}
            {info.phone || info.email ? (
              <View style={{ marginHorizontal: -space[4] }}>
                {info.phone ? (
                  <ListRow
                    leadingIcon="phone"
                    leadingBadge
                    title={t("help.call")}
                    subtitle={info.phone}
                    accessibilityLabel={`${t("help.call")}, ${info.phone}`}
                    chevron
                    onPress={() => void open(`tel:${info.phone}`)}
                  />
                ) : null}
                {info.email ? (
                  <ListRow
                    leadingIcon="message"
                    leadingBadge
                    title={t("help.message")}
                    subtitle={t("help.messageHint")}
                    chevron
                    onPress={() => void open(`mailto:${info.email}`)}
                  />
                ) : null}
              </View>
            ) : (
              <Text role="body" tone="muted">
                {t("help.noContact")}
              </Text>
            )}
            {problem ? <Banner tone="danger">{problem}</Banner> : null}
          </Section>
          <Section title={t("help.questions")}>
            <View style={{ marginHorizontal: -space[4] }}>
              {QUESTIONS.map((q) => (
                <ListRow key={q} title={t(`help.q.${q}`)} chevron onPress={() => setQuestion(q)} />
              ))}
            </View>
          </Section>
        </>
      )}
      <BottomSheet
        visible={question !== null}
        onClose={() => setQuestion(null)}
        title={question ? t(`help.q.${question}`) : ""}
        closeLabel={t("booking.close")}
      >
        {question ? <Text role="body">{t(`help.a.${question}`)}</Text> : null}
      </BottomSheet>
    </Screen>
  );
}
