import { formatDualDate } from "@beavent/calendar";
import {
  Banner,
  Button,
  EmptyState,
  Screen,
  Section,
  SkeletonRows,
  StepUpSheet,
  Text,
  useApp,
  useToast,
} from "@beavent/native";
import { space } from "@beavent/ui";
import {
  blockerLines,
  canKeepAccount,
  deletionPanel,
  exportPanel,
  type PrivacyBlocker,
  type PrivacyOverview,
} from "@beavent/venue";
import { Stack, useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Linking, View } from "react-native";

import { ConfirmSheet } from "../../components/account/confirm-sheet";
import { noticeLanguage, outcomeOf, type Outcome } from "../../lib/your-data";

type Load = PrivacyOverview | "loading" | "error" | "offline";
/** The request a fresh code is being asked for; it is sent again once the code is confirmed. */
type Pending =
  { action: "export" } | { action: "download"; exportId: string } | { action: "delete" };

/**
 * Your data (B6): download a copy of what Beavent keeps, pause the account, delete it. Downloading and deleting ask for
 * a fresh code (the shared sheet); deleting is confirmed first, waits the grace period and can be cancelled with "Keep
 * my account"; what stops a deletion is listed in plain sentences.
 */
export default function YourDataScreen() {
  const { api, t, display, language, signedIn } = useApp();
  const router = useRouter();
  const toast = useToast();
  const [overview, setOverview] = useState<Load>("loading");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [refused, setRefused] = useState<PrivacyBlocker[] | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [stepUp, setStepUp] = useState<Pending | null>(null);

  const load = useCallback(() => {
    let cancelled = false;
    api
      .GET("/v1/me/privacy")
      .then(({ data }) => {
        if (!cancelled) setOverview(data ?? "error");
      })
      .catch(() => {
        if (!cancelled) setOverview("offline");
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
    setOverview("loading");
    load();
  };

  const day = (iso?: string) => (iso ? formatDualDate(iso, display, { year: true }) : null);

  /** Handles a request's outcome; true when it is finished (nothing more to do for it). */
  const settle = (outcome: Outcome, pending: Pending | null, errorKey: Parameters<typeof t>[0]) => {
    switch (outcome.kind) {
      case "done":
        return true;
      case "stepUp":
        setStepUp(pending);
        return false;
      case "blocked":
        setRefused(outcome.blockers);
        setConfirming(false);
        load();
        return false;
      case "limit":
      case "stale":
        load();
        return false;
      case "signedOut":
        router.push("/sign-in");
        return false;
      default:
        setProblem(t(errorKey));
        return false;
    }
  };

  async function run(pending: Pending) {
    setBusy(true);
    setProblem(null);
    try {
      if (pending.action === "export") {
        const { response, error } = await api.POST("/v1/me/data-exports", {
          body: noticeLanguage(language),
        });
        if (settle(outcomeOf(response.status, error), pending, "yourData.export.error")) {
          toast.show(t("yourData.export.queued"));
          load();
        }
      } else if (pending.action === "download") {
        const { data, response, error } = await api.POST("/v1/me/data-exports/{exportId}/link", {
          params: { path: { exportId: pending.exportId } },
        });
        if (settle(outcomeOf(response.status, error), pending, "yourData.export.error") && data) {
          await Linking.openURL(data.url);
          toast.show(t("yourData.export.started"));
        }
      } else {
        const { response, error } = await api.POST("/v1/me/deletion", {
          body: noticeLanguage(language),
        });
        if (settle(outcomeOf(response.status, error), pending, "yourData.delete.error")) {
          setConfirming(false);
          load();
        }
      }
    } catch {
      setProblem(t("yourData.offline"));
    } finally {
      setBusy(false);
    }
  }

  async function simple(
    request: () => Promise<{ data?: PrivacyOverview; response: Response }>,
    errorKey: Parameters<typeof t>[0],
    done?: string,
  ) {
    setBusy(true);
    setProblem(null);
    try {
      const { data, response } = await request();
      const outcome = outcomeOf(response.status);
      if (outcome.kind === "done" && data) {
        setOverview(data);
        if (done) toast.show(done);
      } else settle(outcome, null, errorKey);
    } catch {
      setProblem(t("yourData.offline"));
    } finally {
      setBusy(false);
    }
  }

  const header = <Stack.Screen options={{ title: t("yourData.title") }} />;

  if (!signedIn) {
    return (
      <Screen edges={[]}>
        {header}
        <EmptyState
          title={t("account.signedOut.title")}
          body={t("yourData.signedOut")}
          action={{ label: t("nav.signIn"), onPress: () => router.push("/sign-in") }}
        />
      </Screen>
    );
  }
  if (overview === "loading") {
    return (
      <Screen edges={[]}>
        {header}
        <SkeletonRows count={3} />
      </Screen>
    );
  }
  if (overview === "error" || overview === "offline") {
    return (
      <Screen edges={[]}>
        {header}
        <Banner tone={overview === "offline" ? "warning" : "danger"}>
          {overview === "offline" ? t("yourData.offline") : t("yourData.error")}
        </Banner>
        <View style={{ alignItems: "flex-start" }}>
          <Button variant="secondary" label={t("action.retry")} onPress={retry} />
        </View>
      </Screen>
    );
  }

  const exp = exportPanel(overview);
  const del = deletionPanel(overview);
  const deletionActive =
    del.kind === "scheduled" || del.kind === "postponed" || del.kind === "inProgress";
  const askFrom = "askFrom" in exp ? exp.askFrom : undefined;
  const canAsk = "canAsk" in exp && exp.canAsk;
  const shownBlockers = refused ?? (del.kind === "blocked" ? del.blockers : null);

  return (
    <Screen edges={[]}>
      {header}
      <Text role="body" tone="muted">
        {t("yourData.intro")}
      </Text>
      {problem ? <Banner tone="danger">{problem}</Banner> : null}

      <Section title={t("yourData.export.title")}>
        <Text role="body" tone="muted">
          {t("yourData.export.body")}
        </Text>
        {exp.kind === "queued" ? (
          <>
            <Text role="body">{t("yourData.export.queued")}</Text>
            <View style={{ alignItems: "flex-start" }}>
              <Button
                flush
                variant="tertiary"
                size="sm"
                label={t("yourData.export.refresh")}
                onPress={retry}
              />
            </View>
          </>
        ) : null}
        {exp.kind === "ready" ? (
          <>
            {exp.until ? (
              <DayLine
                text={t("yourData.export.ready", { date: day(exp.until)!.primary })}
                other={day(exp.until)!.secondary}
              />
            ) : null}
            <Text role="caption" tone="muted">
              {t("yourData.export.downloadHint")}
            </Text>
            <Button
              block
              variant={deletionActive ? "secondary" : "primary"}
              loading={busy && stepUp === null}
              label={t("yourData.export.download")}
              onPress={() => void run({ action: "download", exportId: exp.exportId })}
            />
          </>
        ) : null}
        {exp.kind === "failed" ? (
          <Banner tone="danger">{t("yourData.export.failed")}</Banner>
        ) : null}
        {exp.kind === "expired" ? (
          <Text role="body" tone="muted">
            {t("yourData.export.expired")}
          </Text>
        ) : null}
        {exp.kind !== "queued" && !canAsk && askFrom ? (
          <DayLine
            text={t("yourData.export.limit", { date: day(askFrom)!.primary })}
            other={day(askFrom)!.secondary}
          />
        ) : null}
        {exp.kind !== "queued" && canAsk ? (
          <Button
            block
            variant="secondary"
            disabled={busy}
            label={exp.kind === "none" ? t("yourData.export.ask") : t("yourData.export.askAgain")}
            onPress={() => void run({ action: "export" })}
          />
        ) : null}
      </Section>

      <Section title={t("yourData.pause.title")}>
        <Text role="body" tone="muted">
          {t("yourData.pause.body")}
        </Text>
        {overview.paused ? (
          deletionActive ? (
            <Text role="body">{t("yourData.pause.byDeletion")}</Text>
          ) : overview.pausedAt ? (
            <DayLine
              text={t("yourData.pause.on", { date: day(overview.pausedAt)!.primary })}
              other={day(overview.pausedAt)!.secondary}
            />
          ) : null
        ) : null}
        {del.kind !== "inProgress" ? (
          <Button
            block
            variant="secondary"
            disabled={busy}
            label={overview.paused ? t("yourData.pause.resume") : t("yourData.pause.action")}
            onPress={() =>
              void simple(
                () => (overview.paused ? api.DELETE("/v1/me/pause") : api.PUT("/v1/me/pause")),
                "yourData.pause.error",
              )
            }
          />
        ) : null}
      </Section>

      <Section title={t("yourData.delete.title")}>
        {del.kind === "available" || del.kind === "blocked" ? (
          <>
            <Text role="body" tone="muted">
              {t("yourData.delete.body", { days: overview.gracePeriodDays })}
            </Text>
            <Text role="body" tone="muted">
              {t("yourData.delete.keeps")}
            </Text>
          </>
        ) : null}
        {shownBlockers ? (
          <Banner tone="warning">
            {[
              t("yourData.delete.blockedTitle"),
              t("yourData.delete.blockedBody"),
              ...blockerLines(shownBlockers, t).map((line) => `• ${line}`),
            ].join("\n")}
          </Banner>
        ) : null}
        {del.kind === "scheduled" && del.on ? (
          <DayLine
            text={t("yourData.delete.scheduled", { date: day(del.on)!.primary })}
            other={day(del.on)!.secondary}
          />
        ) : null}
        {del.kind === "postponed" ? (
          <>
            <Text role="body">
              {t("yourData.delete.postponed", { date: del.on ? day(del.on)!.primary : "" })}
            </Text>
            <Banner tone="warning">
              {[
                t("yourData.delete.blockedBody"),
                ...blockerLines(del.blockers, t).map((line) => `• ${line}`),
              ].join("\n")}
            </Banner>
          </>
        ) : null}
        {del.kind === "inProgress" ? (
          <Text role="body">{t("yourData.delete.inProgress")}</Text>
        ) : null}
        {canKeepAccount(del) ? (
          <Button
            block
            loading={busy}
            label={t("yourData.delete.keep")}
            onPress={() =>
              void simple(
                () => api.POST("/v1/me/deletion/cancel"),
                "yourData.delete.error",
                t("yourData.delete.cancelled"),
              )
            }
          />
        ) : null}
        {del.kind === "available" && !refused ? (
          <View style={{ alignItems: "flex-start" }}>
            <Button
              flush
              variant="destructiveTertiary"
              disabled={busy}
              label={t("yourData.delete.action")}
              onPress={() => {
                setProblem(null);
                setConfirming(true);
              }}
            />
          </View>
        ) : null}
      </Section>

      <ConfirmSheet
        visible={confirming && stepUp === null}
        title={t("yourData.delete.confirmTitle")}
        body={t("yourData.delete.confirmBody", { days: overview.gracePeriodDays })}
        confirmLabel={t("yourData.delete.confirm")}
        busy={busy}
        error={problem}
        onConfirm={() => void run({ action: "delete" })}
        onClose={() => setConfirming(false)}
      />

      <StepUpSheet
        visible={stepUp !== null}
        why={
          stepUp?.action === "delete"
            ? t("yourData.delete.stepUpWhy")
            : t("yourData.export.stepUpWhy")
        }
        onClose={() => {
          setStepUp(null);
          setConfirming(false);
        }}
        onConfirmed={() => {
          const again = stepUp;
          setStepUp(null);
          if (again) void run(again);
        }}
      />
    </Screen>
  );
}

/** A sentence that names a day in the reader's calendar, with the same day in the other calendar under it (DD7). */
function DayLine({ text, other }: { text: string; other: string }) {
  return (
    <View style={{ gap: space[1] }} accessible accessibilityLabel={`${text} ${other}`}>
      <Text role="body">{text}</Text>
      <Text role="caption" tone="muted">
        {other}
      </Text>
    </View>
  );
}
