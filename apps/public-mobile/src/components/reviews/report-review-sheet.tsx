import {
  Banner,
  BottomSheet,
  Button,
  OptionRow,
  SignInPanel,
  Text,
  TextField,
  useApp,
} from "@beavent/native";
import { space } from "@beavent/ui";
import { useState } from "react";
import { View } from "react-native";

/** The reasons the API takes (an open set: the API may add more, these are the ones the sheet offers). */
export const REPORT_REASONS = ["SPAM", "OFFENSIVE", "NOT_ABOUT_EVENT", "OTHER"] as const;
type Reason = (typeof REPORT_REASONS)[number];

/** The API's limit for the note that comes with a report (`EventReviews.MAX_REPORT_NOTE`). */
export const REPORT_NOTE_MAX = 500;

type Done = "sent" | "already";

/**
 * A reader reports a published review of an event (`POST /v1/events/{organizerSlug}/{eventSlug}/reviews/{reviewId}/report`):
 * pick a reason, add a note if they want, send. Signed out, the sheet asks for the sign-in inline (DD10) and goes on to
 * the reasons when it is done. The answer is shown in the sheet: sent, already reported before (the API is idempotent),
 * the person's own review, no connection, or another error with the form kept so they can try again.
 *
 * Props: `visible`, `onClose`, `organizerSlug`, `eventSlug`, `reviewId` (the review being reported; `null` while closed).
 */
export function ReportReviewSheet({
  visible,
  onClose,
  organizerSlug,
  eventSlug,
  reviewId,
}: {
  visible: boolean;
  onClose: () => void;
  organizerSlug: string;
  eventSlug: string;
  reviewId: string | null;
}) {
  const { api, t, signedIn } = useApp();
  const [reason, setReason] = useState<Reason | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    onClose();
    setReason(null);
    setNote("");
    setDone(null);
    setError(null);
  };

  const send = async () => {
    if (!reason || !reviewId) return;
    setBusy(true);
    setError(null);
    try {
      const { data, response } = await api.POST(
        "/v1/events/{organizerSlug}/{eventSlug}/reviews/{reviewId}/report",
        {
          params: { path: { organizerSlug, eventSlug, reviewId } },
          body: { reason, note: note.trim() || undefined },
        },
      );
      if (data) setDone(data.status === "ALREADY_REPORTED" ? "already" : "sent");
      else if (response.status === 422) setError(t("eventReviews.report.own"));
      else setError(t("eventReviews.report.error"));
    } catch {
      setError(t("eventReviews.report.offline"));
    } finally {
      setBusy(false);
    }
  };

  const footer = done ? (
    <Button block label={t("eventReviews.report.close")} onPress={close} />
  ) : signedIn ? (
    <Button
      block
      label={t("eventReviews.report.send")}
      loading={busy}
      disabled={!reason}
      onPress={send}
    />
  ) : undefined;

  return (
    <BottomSheet
      visible={visible}
      onClose={close}
      title={t("eventReviews.report.title")}
      closeLabel={t("eventReviews.report.close")}
      footer={footer}
    >
      {done ? (
        <Banner tone="success">
          {t(done === "sent" ? "eventReviews.report.sent" : "eventReviews.report.already")}
        </Banner>
      ) : !signedIn ? (
        <View style={{ gap: space[4] }}>
          <Text tone="muted">{t("eventReviews.report.signIn")}</Text>
          <SignInPanel askName />
        </View>
      ) : (
        <>
          <Text tone="muted">{t("eventReviews.report.intro")}</Text>
          <View accessibilityRole="radiogroup">
            {REPORT_REASONS.map((r) => (
              <OptionRow
                key={r}
                title={t(`eventReviews.report.reason.${r}`)}
                selected={reason === r}
                onPress={() => setReason(r)}
              />
            ))}
          </View>
          <TextField
            label={t("eventReviews.report.note")}
            value={note}
            onChangeText={setNote}
            maxLength={REPORT_NOTE_MAX}
            multiline
          />
          {error ? <Banner tone="danger">{error}</Banner> : null}
        </>
      )}
    </BottomSheet>
  );
}
