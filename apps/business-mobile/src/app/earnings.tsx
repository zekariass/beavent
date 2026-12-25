import type { Schemas } from "@beavent/api-client";
import { defaultDisplayPreferences, formatDualDate } from "@beavent/calendar";
import type { MessageKey } from "@beavent/i18n";
import {
  Banner,
  EmptyState,
  openWeb,
  Row,
  Rows,
  Screen,
  Section,
  SignInPanel,
  SkeletonRows,
  StatusLabel,
  Text,
  useApp,
  type StatusTone,
} from "@beavent/native";
import { space } from "@beavent/ui";
import { calendarLanguage, price } from "@beavent/venue";
import { Stack } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { ProblemState } from "@/components/problem-state";
import { useWorkspace } from "@/hooks/use-workspace";
import { DEFAULT_ZONE } from "@/lib/when";

type Earnings = Schemas["Earnings"];
type Payout = Schemas["PayoutRow"];
type State =
  | { kind: "loading" }
  | { kind: "ready"; earnings: Earnings }
  | { kind: "forbidden" }
  | { kind: "error" }
  | { kind: "offline" };

/** A payout's status as a label tone: paid is good, a failed or returned one is bad, a cancelled one is quiet. */
const payoutTone = (status: Payout["status"]): StatusTone =>
  status === "PAID"
    ? "success"
    : status === "FAILED" || status === "RETURNED"
      ? "danger"
      : status === "CANCELLED"
        ? "neutral"
        : "info";

/**
 * Earnings (the phone's read-only view of the web console's Earnings page): what is ready for the next payout, on its
 * way, waiting for the visit and paid so far, when payouts are made, and the latest payouts with their status. Needs
 * `payouts.view`. Nothing here moves money: the payout account, its set-up and the statement are on the website.
 */
export default function EarningsScreen() {
  const { api, t, language, signedIn } = useApp();
  const [attempt, setAttempt] = useState(0);
  const workspace = useWorkspace(attempt);
  const [state, setState] = useState<State>({ kind: "loading" });
  const orgId = workspace.state === "ready" ? workspace.orgId : null;

  useEffect(() => {
    if (!orgId) return;
    let cancelled = false;
    const done = (next: State) => !cancelled && setState(next);
    api
      .GET("/v1/orgs/{orgId}/earnings", { params: { path: { orgId } } })
      .then(({ data, response }) =>
        done(
          data
            ? { kind: "ready", earnings: data }
            : response.status === 403
              ? { kind: "forbidden" }
              : { kind: "error" },
        ),
      )
      .catch(() => done({ kind: "offline" }));
    return () => {
      cancelled = true;
    };
  }, [api, orgId, attempt]);

  const title = <Stack.Screen options={{ title: t("earnings.title") }} />;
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

  const onWeb = (page: string) =>
    orgId ? () => void openWeb(`/${language}/business/o/${orgId}/${page}`) : undefined;

  return (
    <Screen edges={[]}>
      {title}
      <Text role="body" tone="muted">
        {t("earnings.intro")}
      </Text>
      {workspace.state === "loading" || state.kind === "loading" ? (
        <SkeletonRows count={5} />
      ) : state.kind === "forbidden" ? (
        <Banner tone="info">{t("business-app-gaps2.earnings.forbidden")}</Banner>
      ) : state.kind === "error" || state.kind === "offline" ? (
        <ProblemState
          title={t("error.generic")}
          body={state.kind === "offline" ? t("error.offline") : t("mobile.today.errorBody")}
          retryLabel={t("action.retry")}
          onRetry={() => {
            setState({ kind: "loading" });
            setAttempt((n) => n + 1);
          }}
        />
      ) : (
        <EarningsBody earnings={state.earnings} onAccount={onWeb("get-paid")} />
      )}
    </Screen>
  );
}

/** The balances, when payouts are made and the latest payouts. */
function EarningsBody({
  earnings: e,
  onAccount,
}: {
  earnings: Earnings;
  onAccount: (() => void) | undefined;
}) {
  const { t, language, display } = useApp();
  const money = (minor: number) => price(minor, e.currency, language);
  const prefs = {
    ...defaultDisplayPreferences(calendarLanguage(language), DEFAULT_ZONE),
    calendar: display.calendar,
  };
  const day = (iso: string) => formatDualDate(iso, prefs, { year: true });
  const quiet =
    e.pendingMinor + e.availableMinor + e.onTheWayMinor + e.paidOutMinor === 0 &&
    e.payouts.length === 0;
  if (quiet)
    return (
      <EmptyState
        icon="wallet"
        title={t("earnings.notReady")}
        action={
          onAccount
            ? { label: t("portal.nav.getPaid"), variant: "secondary", onPress: onAccount }
            : undefined
        }
      />
    );
  const schedule = t(`earnings.schedule.${e.schedule}`, {
    day: e.weekday ? t(`portal.weekday.${e.weekday}` as MessageKey) : "",
  });
  return (
    <View style={{ gap: space[8] }}>
      <View style={{ gap: space[3] }}>
        <Rows>
          <Row
            title={t("earnings.balance.available")}
            subtitle={t("earnings.balance.availableHint")}
            trailing={money(e.availableMinor)}
            trailingTone="strong"
          />
          <Row
            title={t("earnings.balance.onTheWay")}
            subtitle={t("earnings.balance.onTheWayHint")}
            trailing={money(e.onTheWayMinor)}
            trailingTone="strong"
          />
          <Row
            title={t("earnings.balance.pending")}
            subtitle={t("earnings.balance.pendingHint")}
            trailing={money(e.pendingMinor)}
            trailingTone="strong"
          />
          <Row
            title={t("earnings.balance.paid")}
            trailing={money(e.paidOutMinor)}
            trailingTone="strong"
          />
        </Rows>
        <Text tone="muted">{schedule}</Text>
        {e.feesOwedMinor > 0 ? (
          <Banner tone="info">
            {`${t("earnings.balance.feesOwed")}: ${money(e.feesOwedMinor)}. ${t("earnings.balance.feesOwedHint")}`}
          </Banner>
        ) : null}
      </View>
      <Section title={t("earnings.payouts.title")}>
        {e.payouts.length === 0 ? (
          <Text tone="muted">{t("earnings.payouts.empty")}</Text>
        ) : (
          <Rows>
            {e.payouts.map((p) => {
              const when = day(p.paidAt ?? p.createdAt);
              const failed =
                p.status === "FAILED" || p.status === "RETURNED" || p.status === "CANCELLED";
              return (
                <Row
                  key={p.id}
                  titleRole="bodyStrong"
                  title={money(p.amountMinor)}
                  subtitle={[
                    when.primary,
                    when.secondary,
                    p.institutionName
                      ? [p.institutionName, p.accountMasked].filter(Boolean).join(" ")
                      : null,
                    failed
                      ? [p.failureMessage, t("earnings.payout.failedHint")]
                          .filter(Boolean)
                          .join(" ")
                      : null,
                  ]
                    .filter(Boolean)
                    .join("\n")}
                  trailing={
                    <StatusLabel
                      tone={payoutTone(p.status)}
                      label={t(`earnings.payout.${p.status}`)}
                    />
                  }
                />
              );
            })}
          </Rows>
        )}
      </Section>
      {onAccount ? (
        <Rows>
          <Row
            title={t("business-app-gaps2.earnings.account")}
            subtitle={t("business-app-gaps.inbox.web")}
            chevron
            onPress={onAccount}
          />
        </Rows>
      ) : null}
    </View>
  );
}
