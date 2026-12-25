import { problemMessage } from "@beavent/i18n";
import { Banner, BottomSheet, Button, TextField, useApp } from "@beavent/native";
import { space } from "@beavent/ui";
import type { ReviewScope } from "@beavent/venue";
import { useState } from "react";
import { View } from "react-native";

import type { Review } from "./review-row";

/** The API's limit for a reply (`Reviews.MAX_RESPONSE`). */
export const REPLY_MAX = 1000;

/**
 * Answer a review of a place or of an event, change the answer or take it back (`PUT` and `DELETE` on
 * `/v1/orgs/{orgId}/reviews/{reviewId}/response`, or `/event-reviews/` for the events).
 * The sheet opens with the current answer in the field; an empty answer is not sent; an error is shown in the sheet with
 * the text kept so it can be sent again. `onChanged` gets the review as the API now has it.
 */
export function ReplySheet(props: {
  orgId: string;
  scope: ReviewScope;
  /** The review being answered; `null` while the sheet is closed. */
  review: Review | null;
  onClose: () => void;
  onChanged: (review: Review, what: "posted" | "removed") => void;
}) {
  // Each review opens a fresh sheet: the field starts with its current answer and no old error.
  return props.review ? <OpenSheet key={props.review.id} {...props} review={props.review} /> : null;
}

function OpenSheet({
  orgId,
  scope,
  review,
  onClose,
  onChanged,
}: {
  orgId: string;
  scope: ReviewScope;
  review: Review;
  onClose: () => void;
  onChanged: (review: Review, what: "posted" | "removed") => void;
}) {
  const { api, t, language } = useApp();
  const current = review.response?.body;
  const [text, setText] = useState(current ?? "");
  const [busy, setBusy] = useState<"send" | "remove" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fail = (problem: unknown) =>
    setError(problemMessage(problem, t, { language, fallback: t("portal.reviews.error") }));

  const send = async () => {
    if (!text.trim()) return setError(t("business-app-gaps2.reviews.replyNeeded"));
    setBusy("send");
    setError(null);
    try {
      const params = { path: { orgId, reviewId: review.id } };
      const body = { body: text.trim() };
      const { data, error: problem } =
        scope === "events"
          ? await api.PUT("/v1/orgs/{orgId}/event-reviews/{reviewId}/response", { params, body })
          : await api.PUT("/v1/orgs/{orgId}/reviews/{reviewId}/response", { params, body });
      if (data) onChanged(data, "posted");
      else fail(problem);
    } catch {
      setError(t("error.offline"));
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    setBusy("remove");
    setError(null);
    try {
      const params = { path: { orgId, reviewId: review.id } };
      const { data, error: problem } =
        scope === "events"
          ? await api.DELETE("/v1/orgs/{orgId}/event-reviews/{reviewId}/response", { params })
          : await api.DELETE("/v1/orgs/{orgId}/reviews/{reviewId}/response", { params });
      if (data) onChanged(data, "removed");
      else fail(problem);
    } catch {
      setError(t("error.offline"));
    } finally {
      setBusy(null);
    }
  };

  return (
    <BottomSheet
      visible
      onClose={onClose}
      title={current ? t("portal.reviews.replyEdit") : t("portal.reviews.reply")}
      closeLabel={t("booking.close")}
      footer={
        <Button
          block
          label={t("portal.reviews.replySend")}
          loading={busy === "send"}
          disabled={busy !== null || !text.trim()}
          onPress={() => void send()}
        />
      }
    >
      <View style={{ gap: space[3] }}>
        <TextField
          label={t("portal.reviews.replyLabel")}
          value={text}
          onChangeText={setText}
          maxLength={REPLY_MAX}
          multiline
        />
        {error ? <Banner tone="danger">{error}</Banner> : null}
        {current ? (
          <View style={{ alignItems: "flex-start" }}>
            <Button
              flush
              variant="destructiveTertiary"
              label={t("portal.reviews.replyRemove")}
              loading={busy === "remove"}
              disabled={busy !== null}
              onPress={() => void remove()}
            />
          </View>
        ) : null}
      </View>
    </BottomSheet>
  );
}
