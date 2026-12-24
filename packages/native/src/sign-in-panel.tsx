import { isProblem } from "@beavent/api-client";
import { parsePhone } from "@beavent/i18n";
import { space } from "@beavent/ui";
import { useState } from "react";
import { View } from "react-native";

import { Button, CodeCells, Text, TextField, Wordmark } from "./ui";
import { useApp } from "./app-context";
import { authProblemText } from "./auth-problems";
import { checkEmail } from "./contact";
import { clockText, useSecondsUntil } from "./hooks/use-countdown";

/** Wrong codes the API allows on one code before it is used up (identity `max-attempts`, 5 unless configured otherwise). */
const WRONG_CODES_ALLOWED = 5;

interface Challenge {
  id: string;
  resendAfter: string;
  codeLength: number;
}

/**
 * Sign in with a code sent to a phone (SMS) or email address (C-6). With `askName` (the consumer app), someone without a
 * name on file then says what to call them (step 3) before the session starts, so the action that asked for sign-in
 * continues with the name saved and businesses see a name rather than a phone number. `intro` is a sentence above the
 * field that goes away once the code is sent (the field then says where it went). With `headings` (the sign-in screen of
 * the consumer app, Figma M-SI-01..04) each step has its own title: the wordmark and "Sign in", "Enter your code" with
 * code cells, "What should we call you?".
 */
export function SignInPanel({
  askName = false,
  intro,
  headings = false,
}: { askName?: boolean; intro?: string; headings?: boolean } = {}) {
  const { api, t, language, signIn, clientApp, display } = useApp();
  const [destination, setDestination] = useState("");
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const challengeId = challenge?.id ?? null;
  const [code, setCode] = useState("");
  const [wrongCodes, setWrongCodes] = useState(0);
  const [resent, setResent] = useState(false);
  const wait = useSecondsUntil(challenge?.resendAfter);
  // Tokens held back until the name is given (step 3).
  const [pending, setPending] = useState<{ access: string; refresh: string } | null>(null);
  const [given, setGiven] = useState("");
  const [father, setFather] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function nameless(token: string): Promise<boolean> {
    const { data } = await api.GET("/v1/me", { headers: { Authorization: `Bearer ${token}` } });
    return data != null && !data.firstName?.trim() && !data.displayName?.trim();
  }

  /** Asks for a code to the typed phone number or email; false when it could not be sent (the error is shown). */
  async function requestCode(): Promise<boolean> {
    const byEmail = destination.includes("@");
    const phone = byEmail ? null : parsePhone(destination);
    const target = phone?.ok ? phone.e164 : destination.trim().toLowerCase();
    if (byEmail ? checkEmail(target) !== "ok" : !phone?.ok) {
      setError(t("signIn.destination.invalid"));
      return false;
    }
    const { data, error: problem } = await api.POST("/v1/auth/otp/request", {
      body: byEmail
        ? { email: target, purpose: "SIGN_IN", channel: "EMAIL", clientApp, language }
        : { phone: target, purpose: "SIGN_IN", channel: "SMS", clientApp, language },
    });
    if (!data) {
      setError(authProblemText(problem, t, display));
      return false;
    }
    setChallenge({
      id: data.challengeId,
      resendAfter: data.resendAfter,
      codeLength: data.codeLength ?? 6,
    });
    setCode("");
    setWrongCodes(0);
    return true;
  }

  async function resend() {
    setBusy(true);
    setError(null);
    setResent(false);
    try {
      setResent(await requestCode());
    } catch {
      setError(t("error.offline"));
    } finally {
      setBusy(false);
    }
  }

  function changeDestination() {
    setChallenge(null);
    setCode("");
    setError(null);
    setResent(false);
    setWrongCodes(0);
  }

  async function submit() {
    setBusy(true);
    setError(null);
    setResent(false);
    try {
      if (pending) {
        const { error: problem } = await api.PATCH("/v1/me", {
          headers: { Authorization: `Bearer ${pending.access}` },
          body: { firstName: given.trim(), ...(father.trim() ? { lastName: father.trim() } : {}) },
        });
        if (problem)
          setError(isProblem(problem) ? (problem.detail ?? problem.title) : t("error.generic"));
        else await signIn(pending.access, pending.refresh);
      } else if (!challengeId) {
        await requestCode();
      } else {
        const { data, error: problem } = await api.POST("/v1/auth/otp/verify", {
          body: { challengeId, code: code.trim() },
        });
        if (!data) {
          const wrong = isProblem(problem) && problem.status === 401;
          if (wrong) setWrongCodes((n) => n + 1);
          setError(
            wrong && wrongCodes + 1 >= WRONG_CODES_ALLOWED
              ? t("auth.problem.tooManyTries")
              : authProblemText(problem, t, display, { checkingCode: true }),
          );
        } else if (askName && (await nameless(data.accessToken))) {
          setPending({ access: data.accessToken, refresh: data.refreshToken });
        } else {
          await signIn(data.accessToken, data.refreshToken);
        }
      }
    } catch {
      setError(t("error.offline"));
    } finally {
      setBusy(false);
    }
  }

  if (pending) {
    return (
      <View style={{ gap: space[4], alignSelf: "stretch" }}>
        <View style={{ gap: space[2] }}>
          <Text role={headings ? "headline" : "title2"} accessibilityRole="header">
            {t("signIn.name.title")}
          </Text>
          {headings ? (
            <Text role="body" tone="muted">
              {t("signIn.name.hint")}
            </Text>
          ) : null}
        </View>
        <TextField
          label={t("signIn.name.given")}
          value={given}
          onChangeText={setGiven}
          autoComplete="given-name"
          textContentType="givenName"
          maxLength={100}
          error={error}
        />
        <TextField
          label={t("signIn.name.father")}
          helper={t("signIn.name.fatherHint")}
          value={father}
          onChangeText={setFather}
          autoComplete="family-name"
          textContentType="familyName"
          maxLength={100}
          returnKeyType="done"
          onSubmitEditing={() => given.trim() && void submit()}
        />
        <Button
          block
          size="lg"
          loading={busy}
          disabled={!given.trim()}
          label={t("signIn.name.continue")}
          onPress={() => void submit()}
        />
      </View>
    );
  }

  const usedUp = wrongCodes >= WRONG_CODES_ALLOWED;
  return (
    <View style={{ gap: space[4], alignSelf: "stretch" }}>
      {headings && !challengeId ? (
        <View style={{ gap: space[2] }}>
          <Wordmark />
          <Text role="display" accessibilityRole="header">
            {t("nav.signIn")}
          </Text>
        </View>
      ) : null}
      {headings && challengeId ? (
        <View style={{ gap: space[2] }}>
          <Text role="display" accessibilityRole="header">
            {t("signIn.code.title")}
          </Text>
          <View
            style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space[2] }}
          >
            <Text role="body" tone="muted">
              {t("portal.signIn.codeSentTo", { destination })}
            </Text>
            <Button
              variant="tertiary"
              size="sm"
              label={t("signIn.code.change")}
              accessibilityLabel={t("signIn.code.changeLabel")}
              onPress={changeDestination}
            />
          </View>
        </View>
      ) : null}
      {intro && !challengeId ? (
        <Text role="body" tone="muted">
          {intro}
        </Text>
      ) : null}
      {!challengeId ? (
        <TextField
          label={t("portal.signIn.destination")}
          helper={t("signIn.destination.hint")}
          value={destination}
          onChangeText={setDestination}
          autoCapitalize="none"
          keyboardType="email-address"
          returnKeyType="send"
          onSubmitEditing={() => void submit()}
          error={error}
        />
      ) : headings ? (
        <View style={{ gap: space[2] }}>
          <CodeCells
            label={t("signIn.code.label")}
            value={code}
            onChangeText={setCode}
            length={challenge?.codeLength ?? 6}
            error={!!error}
            autoFocus
          />
          {error ? (
            <Text role="caption" tone="danger" accessibilityLiveRegion="polite">
              {error}
            </Text>
          ) : null}
        </View>
      ) : (
        <TextField
          label={t("portal.signIn.codeSentTo", { destination })}
          value={code}
          onChangeText={setCode}
          keyboardType="number-pad"
          textContentType="oneTimeCode"
          autoComplete="one-time-code"
          maxLength={challenge?.codeLength ?? 8}
          returnKeyType="done"
          editable={!usedUp}
          onSubmitEditing={() => void submit()}
          error={error}
        />
      )}
      <Button
        block
        size="lg"
        loading={busy}
        disabled={challengeId ? usedUp || code.trim().length < 4 : false}
        label={challengeId ? t("portal.signIn.submit") : t("portal.signIn.sendCode")}
        onPress={() => void submit()}
      />
      {challengeId ? (
        <View style={{ gap: space[2], alignItems: "flex-start" }}>
          {headings ? null : (
            <Button
              variant="tertiary"
              size="sm"
              label={t("signIn.code.change")}
              accessibilityLabel={t("signIn.code.changeLabel")}
              onPress={changeDestination}
            />
          )}
          {resent && wait > 0 ? (
            <Text role="label" tone="muted" accessibilityLiveRegion="polite">
              {t("signIn.resend.sent")}
            </Text>
          ) : null}
          {wait > 0 ? (
            <Text role="label" tone="muted" numeric>
              {t("signIn.resend.wait", { time: clockText(wait) })}
            </Text>
          ) : (
            <Button
              variant="secondary"
              size="sm"
              disabled={busy}
              label={t("signIn.resend.action")}
              onPress={() => void resend()}
            />
          )}
        </View>
      ) : null}
    </View>
  );
}
