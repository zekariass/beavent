import {
  Banner,
  CodeCells,
  Button,
  Icon,
  Screen,
  Skeleton,
  StepUpSheet,
  StickyActionBar,
  Text,
  TextField,
  authProblemText,
  checkEmail,
  classifyAuthProblem,
  clockText,
  useApp,
  useSecondsUntil,
  whenText,
} from "@beavent/native";
import { parsePhone } from "@beavent/i18n";
import { radius, space } from "@beavent/ui";
import { Stack, useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";

import { useMe } from "../../hooks/use-me";

/** Wrong codes the API allows on one code before it is used up (identity `max-attempts`, 5 unless configured otherwise). */
const WRONG_CODES_ALLOWED = 5;

type Kind = "phone" | "email";

interface Challenge {
  id: string;
  resendAfter: string;
  codeLength: number;
}

interface Done {
  otherSessionsEnded: number;
  heldUntil?: string;
}

/**
 * Change the phone number (or add or change the email address) that signs the person in. Three steps, as the API has
 * them: the new value, a fresh code to the number or email they sign in with now (the step-up sheet, asked for only
 * when the API says so), a code to the NEW value; then what happened, in plain words: other devices signed out, and the
 * 24-hour hold on actions that need a fresh code. Nothing shows as changed before the API confirms.
 */
export function ContactChange({ kind }: { kind: Kind }) {
  const { api, t, language, display, colors } = useApp();
  const router = useRouter();
  const { state, retry } = useMe();
  const [value, setValue] = useState("");
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [code, setCode] = useState("");
  const [wrongCodes, setWrongCodes] = useState(0);
  const [sheet, setSheet] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const wait = useSecondsUntil(challenge?.resendAfter);

  const me = state.status === "ready" ? state.me : null;
  const current = kind === "phone" ? me?.phone : me?.email;
  const hasEmail = kind === "email" && !!me?.email;
  const title =
    kind === "phone"
      ? t("account.phone.title")
      : hasEmail
        ? t("account.email.titleChange")
        : t("account.email.titleAdd");
  const typedPhone = kind === "phone" ? parsePhone(value) : null;
  const target = typedPhone?.ok ? typedPhone.e164 : value.trim().toLowerCase();
  const usedUp = wrongCodes >= WRONG_CODES_ALLOWED;

  /** What is wrong with the typed value, before the API is asked. */
  function localError(): string | null {
    if (kind === "phone") {
      if (!typedPhone?.ok) return t("account.phone.invalid");
      if (target === current) return t("account.phone.same");
      return null;
    }
    const check = checkEmail(target);
    if (check === "plus") return t("account.email.plus");
    if (check === "invalid") return t("account.email.invalid");
    if (target === current?.toLowerCase()) return t("account.email.same");
    return null;
  }

  /** Asks for the code to the new value. A step-up that is not fresh opens the sheet; confirming it asks again. */
  async function requestCode() {
    const problem = localError();
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const lang = language === "am" ? "am" : "en";
      const { data, error: failed } =
        kind === "phone"
          ? await api.POST("/v1/me/phone-change", { body: { phone: target, language: lang } })
          : await api.POST("/v1/me/email-change", { body: { email: target, language: lang } });
      if (data) {
        setChallenge({
          id: data.challengeId,
          resendAfter: data.resendAfter,
          codeLength: data.codeLength ?? 6,
        });
        setCode("");
        setWrongCodes(0);
      } else if (classifyAuthProblem(failed).kind === "stepUp") {
        setSheet(true);
      } else if (
        kind === "email" &&
        classifyAuthProblem(failed).kind === "forbidden" &&
        me &&
        !me.phoneVerified
      ) {
        setError(t("account.email.needsPhone"));
      } else {
        setError(authProblemText(failed, t, display, { subject: kind }));
      }
    } catch {
      setError(t("error.offline"));
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (!challenge) return;
    setBusy(true);
    setError(null);
    try {
      const body = { challengeId: challenge.id, code: code.trim() };
      const { data, error: failed } =
        kind === "phone"
          ? await api.POST("/v1/me/phone-change/confirm", { body })
          : await api.POST("/v1/me/email-change/confirm", { body });
      if (data) {
        setDone({
          otherSessionsEnded: data.otherSessionsEnded,
          heldUntil: data.sensitiveActionsHeldUntil,
        });
        return;
      }
      const wrong = classifyAuthProblem(failed, true).kind === "wrongCode";
      if (wrong) setWrongCodes((n) => n + 1);
      setError(
        wrong && wrongCodes + 1 >= WRONG_CODES_ALLOWED
          ? t("auth.problem.tooManyTries")
          : authProblemText(failed, t, display, { subject: kind, checkingCode: true }),
      );
    } catch {
      setError(t("error.offline"));
    } finally {
      setBusy(false);
    }
  }

  function chooseAnother() {
    setChallenge(null);
    setCode("");
    setWrongCodes(0);
    setError(null);
  }

  const header = <Stack.Screen options={{ title, headerBackVisible: !done }} />;

  if (state.status === "loading") {
    return (
      <Screen edges={[]}>
        {header}
        <Skeleton width="60%" height={24} />
        <Skeleton height={52} />
      </Screen>
    );
  }
  if (state.status !== "ready") {
    return (
      <Screen edges={[]}>
        {header}
        <Banner tone={state.status === "offline" ? "warning" : "danger"}>
          {state.status === "offline" ? t("error.offline") : t("account.profile.error")}
        </Banner>
        <Button variant="secondary" label={t("action.retry")} onPress={retry} />
      </Screen>
    );
  }

  if (done) {
    const heldWhen = done.heldUntil ? whenText(done.heldUntil, display) : null;
    return (
      <View style={{ flex: 1 }}>
        <Screen edges={[]}>
          {header}
          <View style={{ gap: space[3] }}>
            <View
              style={{
                width: 64,
                height: 64,
                borderRadius: radius.full,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: colors.successSubtle,
              }}
            >
              <Icon name="success" size="lg" tone="success" />
            </View>
            <Text role="title1" accessibilityRole="header">
              {kind === "phone" ? t("account.phone.doneTitle") : t("account.email.doneTitle")}
            </Text>
            <Text role="body">
              {kind === "phone"
                ? t("account.phone.doneBody", { phone: target })
                : t("account.email.doneBody", { email: target })}
            </Text>
            <Text role="body" tone="muted">
              {t("account.change.otherDevices", { count: done.otherSessionsEnded })}
            </Text>
            <Text role="body" tone="muted">
              {t("account.change.notice")}
            </Text>
          </View>
          <View style={{ gap: space[3] }}>
            <Text role="title2" accessibilityRole="header">
              {t("account.change.hold.title")}
            </Text>
            <Banner tone="info">
              {heldWhen
                ? t("account.change.hold.body", { when: heldWhen })
                : t("account.change.hold.bodyNoTime")}
            </Banner>
          </View>
        </Screen>
        <StickyActionBar label={t("account.change.done")} onPress={() => router.back()} />
      </View>
    );
  }

  const sentTo = kind === "phone" ? "account.phone.codeSentTo" : "account.email.codeSentTo";
  return (
    <View style={{ flex: 1 }}>
      <Screen edges={[]}>
        {header}
        {challenge ? (
          <Text role="title1" accessibilityRole="header">
            {t("account.change.codeTitle")}
          </Text>
        ) : (
          <Text role="body">
            {kind === "phone" ? t("account.phone.intro") : t("account.email.intro")}
          </Text>
        )}
        {current && !challenge ? (
          <View style={{ gap: space[1] }}>
            <Text role="caption" tone="muted">
              {kind === "phone" ? t("account.phone.row") : t("account.email.row")}
            </Text>
            <Text role="bodyStrong" numeric>
              {current}
            </Text>
          </View>
        ) : null}

        {!challenge ? (
          <View style={{ gap: space[4] }}>
            <TextField
              label={kind === "phone" ? t("account.phone.new") : t("account.email.new")}
              helper={kind === "phone" ? t("account.phone.newHint") : t("account.email.newHint")}
              value={value}
              onChangeText={setValue}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType={kind === "phone" ? "phone-pad" : "email-address"}
              textContentType={kind === "phone" ? "telephoneNumber" : "emailAddress"}
              returnKeyType="send"
              onSubmitEditing={() => void requestCode()}
              error={error}
            />
            <Banner tone="warning" icon="timer">
              {t("account.change.warning")}
            </Banner>
          </View>
        ) : (
          <View style={{ gap: space[4] }}>
            <View style={{ gap: space[2] }}>
              <Text role="body" tone="muted">
                {t(sentTo, { destination: target })}
              </Text>
              <CodeCells
                label={t("signIn.code.label")}
                value={code}
                onChangeText={setCode}
                length={challenge.codeLength}
                error={!!error}
                autoFocus
              />
              {error ? (
                <Text role="caption" tone="danger" accessibilityLiveRegion="polite">
                  {error}
                </Text>
              ) : null}
            </View>
            <View style={{ gap: space[2], alignItems: "flex-start" }}>
              {wait > 0 ? (
                <Text role="label" tone="muted" numeric>
                  {t("account.change.resendWait", { time: clockText(wait) })}
                </Text>
              ) : (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  label={t("account.change.resend")}
                  onPress={() => void requestCode()}
                />
              )}
              <Button
                variant="tertiary"
                size="sm"
                disabled={busy}
                label={t("account.change.back")}
                onPress={chooseAnother}
              />
            </View>
          </View>
        )}

        {/* The fresh code to the number or email they sign in with now; confirming sends the same request again. */}
        <StepUpSheet
          visible={sheet}
          why={t("account.change.stepUpWhy")}
          onClose={() => setSheet(false)}
          onConfirmed={() => {
            setSheet(false);
            void requestCode();
          }}
        />
      </Screen>
      {challenge ? (
        <StickyActionBar
          label={t("account.change.confirm")}
          loading={busy}
          disabled={usedUp || code.trim().length < 4}
          onPress={() => void confirm()}
        />
      ) : (
        <StickyActionBar
          label={t("account.change.continue")}
          loading={busy}
          disabled={value.trim().length === 0}
          onPress={() => void requestCode()}
        />
      )}
    </View>
  );
}
