import type { Schemas } from "@beavent/api-client";
import { problemMessage } from "@beavent/i18n";
import { Banner, BottomSheet, Button, OptionRow, Text, TextField, useApp } from "@beavent/native";
import { space } from "@beavent/ui";
import { useState } from "react";
import { View } from "react-native";

type Review = Schemas["BusinessReview"];
type Reason = Schemas["ReviewReportInput"]["reason"];

/** The reasons the API takes for a review of a place, in the order the web console shows them. */
export const REPORT_REASONS: readonly Reason[] = [
  "INAPPROPRIATE",
  "HARASSMENT",
  "MISLEADING_PRICE",
  "UNSAFE",
  "OTHER",
];

/** The API's limit for the details that come with a report. */
export const DETAILS_MAX = 500;

/**
 * Ask platform staff to look at a review that breaks the rules (`POST /v1/orgs/{orgId}/reviews/{reviewId}/report`): pick
 * why, add details if wanted, send. The answer is the review with `reported` set; an error stays in the sheet with the
 * form kept.
 */
export function ReportSheet(props: {
  orgId: string;
  /** The review being reported; `null` while the sheet is closed. */
  review: Review | null;
  onClose: () => void;
  onReported: (review: Review) => void;
}) {
  // Each review opens a fresh sheet: the usual reason, empty details, no old error.
  return props.review ? <OpenSheet key={props.review.id} {...props} review={props.review} /> : null;
}

function OpenSheet({
  orgId,
  review,
  onClose,
  onReported,
}: {
  orgId: string;
  review: Review;
  onClose: () => void;
  onReported: (review: Review) => void;
}) {
  const { api, t, language } = useApp();
  const [reason, setReason] = useState<Reason>("INAPPROPRIATE");
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      const { data, error: problem } = await api.POST(
        "/v1/orgs/{orgId}/reviews/{reviewId}/report",
        {
          params: { path: { orgId, reviewId: review.id } },
          body: { reason, details: details.trim() || undefined },
        },
      );
      if (data) onReported(data);
      else setError(problemMessage(problem, t, { language, fallback: t("portal.reviews.error") }));
    } catch {
      setError(t("error.offline"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <BottomSheet
      visible
      onClose={onClose}
      title={t("portal.reviews.report")}
      closeLabel={t("booking.close")}
      footer={
        <Button
          block
          label={t("portal.reviews.reportSend")}
          loading={busy}
          disabled={busy}
          onPress={() => void send()}
        />
      }
    >
      <View style={{ gap: space[3] }}>
        <Text tone="muted">{t("portal.reviews.reportHint")}</Text>
        <Text role="label">{t("portal.reviews.reportReason")}</Text>
        <View accessibilityRole="radiogroup">
          {REPORT_REASONS.map((r) => (
            <OptionRow
              key={r}
              title={t(`portal.reviews.reason.${r}`)}
              selected={reason === r}
              onPress={() => setReason(r)}
            />
          ))}
        </View>
        <TextField
          label={t("portal.reviews.reportDetails")}
          value={details}
          onChangeText={setDetails}
          maxLength={DETAILS_MAX}
          multiline
        />
        {error ? <Banner tone="danger">{error}</Banner> : null}
      </View>
    </BottomSheet>
  );
}
