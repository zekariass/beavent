import { isProblem } from "@beavent/api-client";
import { space } from "@beavent/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { View } from "react-native";

import { useApp } from "./app-context";
import { authProblemText, classifyAuthProblem } from "./auth-problems";
import { clockText, useSecondsUntil } from "./hooks/use-countdown";
import { Banner, BottomSheet, Button, Text, TextField } from "./ui";

/** True when the API answered that the action needs a fresh one-time code first (`403 STEP_UP_REQUIRED`). */
export const stepUpRequired = (problem: unknown): boolean =>
  isProblem(problem) && problem.code === "STEP_UP_REQUIRED";

/**
 * The fresh one-time code a sensitive action asks for (docs/03 §2.6, plan 9.2): a sheet that sends the code to the
 * signed-in person's verified phone (or email) as soon as it opens, takes it, and can send a new one. With the right code
 * the session is replaced by the short-lived step-up session (the API rotates the refresh token, so it is kept) and
 * `onConfirmed` runs: the screen sends the same request again, which now goes through. Wrong or expired codes, a code
 * that could not be sent, and being offline are shown in the sheet; the action stays undone until it is confirmed.
 */
export function StepUpSheet(props: {
  visible: boolean;
  /** Why this action asks, in the words of the action. */
  why: string;
  onClose: () => void;
  onConfirmed: () => void;
}) {
  // Each opening starts clean: nothing of an earlier code is kept.
  return props.visible ? <OpenSheet {...props} /> : null;
}

function OpenSheet({
  visible,
  why,
  onClose,
  onConfirmed,
}: {
  visible: boolean;
  why: string;
  onClose: () => void;
  onConfirmed: () => void;
}) {
  const { api, t, language, clientApp, signIn, display } = useApp();
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [sending, setSending] = useState(true);
  const sentOnce = useRef(false);
  const [checking, setChecking] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [wrong, setWrong] = useState<string | null>(null);
  // A code went to this number a moment ago (the person has just signed in): the API says to wait. The wait is shown
  // as a countdown and the code goes out by itself when it ends (twice at most, then the error is shown).
  const [holdUntil, setHoldUntil] = useState<string | null>(null);
  const wait = useSecondsUntil(holdUntil);
  const waited = useRef(0);

  const send = useCallback(async () => {
    setSending(true);
    setSendError(null);
    setWrong(null);
    setHoldUntil(null);
    try {
      const { data: me } = await api.GET("/v1/me");
      if (!me) {
        setSendError(t("error.generic"));
        return;
      }
      const common = { purpose: "STEP_UP" as const, clientApp, language };
      const body =
        me.phone && me.phoneVerified
          ? { ...common, phone: me.phone, channel: "SMS" as const }
          : me.email && me.emailVerified
            ? { ...common, email: me.email, channel: "EMAIL" as const }
            : null;
      if (!body) {
        setSendError(t("mobile.stepUp.noContact"));
        return;
      }
      const { data, error } = await api.POST("/v1/auth/otp/request", { body });
      if (!data) {
        // The held-after-a-change and too-many-codes answers are worded here, in the person's language.
        const problem = classifyAuthProblem(error);
        if (problem.retryAfterSeconds && waited.current < 2) {
          waited.current += 1;
          setHoldUntil(new Date(Date.now() + problem.retryAfterSeconds * 1000).toISOString());
          return;
        }
        setSendError(
          problem.kind === "generic"
            ? t("mobile.stepUp.sendError")
            : authProblemText(error, t, display),
        );
        return;
      }
      waited.current = 0;
      setChallengeId(data.challengeId);
      setSentTo("phone" in body ? body.phone : body.email);
      setCode("");
    } catch {
      setSendError(t("error.offline"));
    } finally {
      setSending(false);
    }
  }, [api, t, language, clientApp, display]);

  // A code goes out when the sheet opens.
  useEffect(() => {
    const first = setTimeout(() => {
      // One code per opening, even if the sheet renders again.
      if (sentOnce.current) return;
      sentOnce.current = true;
      void send();
    }, 0);
    return () => clearTimeout(first);
  }, [send]);

  // The wait is over: ask again.
  const waiting = holdUntil !== null;
  useEffect(() => {
    if (!waiting || wait > 0) return;
    const again = setTimeout(() => void send(), 0);
    return () => clearTimeout(again);
  }, [waiting, wait, send]);

  async function confirm() {
    if (!challengeId) return;
    setChecking(true);
    setWrong(null);
    try {
      const { data, error } = await api.POST("/v1/auth/step-up", {
        body: { challengeId, code: code.trim() },
      });
      if (!data) {
        const kind = classifyAuthProblem(error, true).kind;
        setWrong(
          kind === "wrongCode" || kind === "generic" || kind === "validation"
            ? t("mobile.stepUp.wrong")
            : authProblemText(error, t, display, { checkingCode: true }),
        );
        return;
      }
      // The step-up rotates the session: keep both tokens, or the next refresh would look like token reuse.
      await signIn(data.accessToken, data.refreshToken);
      onConfirmed();
    } catch {
      setWrong(t("error.offline"));
    } finally {
      setChecking(false);
    }
  }

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={t("mobile.stepUp.title")}
      closeLabel={t("mobile.stepUp.close")}
      footer={
        <>
          <Button
            block
            loading={checking}
            disabled={!challengeId || code.trim().length < 4 || sending}
            label={t("mobile.stepUp.confirm")}
            onPress={() => void confirm()}
          />
          <Button
            block
            variant="secondary"
            disabled={sending || checking || waiting}
            label={sendError && !challengeId ? t("mobile.stepUp.retry") : t("mobile.stepUp.resend")}
            onPress={() => void send()}
          />
        </>
      }
    >
      <Text role="body" tone="muted">
        {why}
      </Text>
      {sending && !waiting ? (
        <Text role="label" tone="muted" accessibilityLiveRegion="polite">
          {t("mobile.stepUp.sending")}
        </Text>
      ) : null}
      {waiting ? (
        <Text role="label" tone="muted" numeric accessibilityLiveRegion="polite">
          {t("mobile.stepUp.wait", { time: clockText(wait) })}
        </Text>
      ) : null}
      {sendError ? <Banner tone="danger">{sendError}</Banner> : null}
      {challengeId && sentTo ? (
        <View style={{ gap: space[3] }}>
          <Text role="label" accessibilityLiveRegion="polite">
            {t("mobile.stepUp.sent", { to: sentTo })}
          </Text>
          <TextField
            label={t("mobile.stepUp.code")}
            value={code}
            onChangeText={setCode}
            keyboardType="number-pad"
            textContentType="oneTimeCode"
            autoComplete="one-time-code"
            maxLength={8}
            returnKeyType="done"
            onSubmitEditing={() => code.trim().length >= 4 && void confirm()}
            error={wrong}
          />
        </View>
      ) : null}
    </BottomSheet>
  );
}
