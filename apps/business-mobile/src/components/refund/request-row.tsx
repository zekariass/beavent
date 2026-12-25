import { problemMessage } from "@beavent/i18n";
import type { Schemas } from "@beavent/api-client";
import {
  Banner,
  Button,
  StepUpSheet,
  Text,
  TextField,
  stepUpRequired,
  useApp,
} from "@beavent/native";
import { space } from "@beavent/ui";
import { price } from "@beavent/venue";
import { useState } from "react";
import { View } from "react-native";

import { birrText, minorOrZero } from "@/lib/money";

/**
 * A request that waits (plan 5.2): who asked, what for and why, and the answer: approve all or less, or decline with a
 * reason the customer is told. Approving gives back only what was paid online, never cash from the drawer.
 */
export function RequestRow({
  orgId,
  item,
  onAnswered,
}: {
  orgId: string;
  item: Schemas["RefundRequestItem"];
  onAnswered: () => void;
}) {
  const { api, t, language } = useApp();
  const money = (minor: number) => price(minor, item.currency, language);
  const most = Math.min(item.requestedMinor, item.askableMinor);
  const [amount, setAmount] = useState(birrText(most));
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"APPROVE" | "DECLINE" | null>(null);
  // Approving a large amount asks for a fresh code (docs/03 §2.6); the same answer is sent again after it.
  const [needsCode, setNeedsCode] = useState(false);
  const give = Math.min(minorOrZero(amount), most);

  async function answer(decision: "APPROVE" | "DECLINE") {
    setError(null);
    if (decision === "DECLINE" && note.trim().length < 3) {
      setError(t("refundRequests.needNote"));
      return;
    }
    setBusy(decision);
    const { response, error: problem } = await api.POST(
      "/v1/orgs/{orgId}/refund-requests/{requestId}/decision",
      {
        params: { path: { orgId, requestId: item.id } },
        body: {
          decision,
          amountMinor: decision === "APPROVE" ? give : undefined,
          note: note.trim() || undefined,
        },
      },
    );
    setBusy(null);
    // The answer is 204 with no body: the status says whether it was saved.
    if (response.ok) onAnswered();
    else if (stepUpRequired(problem)) setNeedsCode(true);
    else setError(problemMessage(problem, t, { language, fallback: t("refundRequests.error") }));
  }

  return (
    <View style={{ gap: space[3], paddingVertical: space[4] }}>
      <View style={{ gap: space[2] }}>
        <Text role="title2">
          {item.customerName ?? ""}
          {item.reference ? ` · ${item.reference}` : ""}
        </Text>
        <Text role="body">
          {t("refundRequests.asked", {
            amount: money(item.requestedMinor),
            reason: t(`refundRequest.reason.${item.reason}`),
          })}
        </Text>
        {item.message ? (
          <Text role="bodySmall" tone="muted">
            {`\u201C${item.message}\u201D`}
          </Text>
        ) : null}
        <Text role="bodySmall" tone="muted" numeric>
          {t("refundRequests.left", { amount: money(item.askableMinor) })}
        </Text>
      </View>
      <TextField
        label={t("refundRequests.amount")}
        value={amount}
        onChangeText={setAmount}
        keyboardType="decimal-pad"
      />
      <TextField
        label={t("refundRequests.note")}
        value={note}
        onChangeText={setNote}
        maxLength={300}
      />
      {error ? <Banner tone="danger">{error}</Banner> : null}
      <View style={{ flexDirection: "row", gap: space[3] }}>
        <View style={{ flex: 1 }}>
          <Button
            block
            variant="secondary"
            loading={busy === "DECLINE"}
            disabled={busy !== null}
            label={t("refundRequests.decline")}
            onPress={() => void answer("DECLINE")}
          />
        </View>
        <View style={{ flex: 1 }}>
          <Button
            block
            loading={busy === "APPROVE"}
            disabled={busy !== null || give === 0}
            label={t("refundRequests.approve", { amount: money(give) })}
            onPress={() => void answer("APPROVE")}
          />
        </View>
      </View>
      <StepUpSheet
        visible={needsCode}
        why={t("refundRequests.stepUp.why")}
        onClose={() => setNeedsCode(false)}
        onConfirmed={() => {
          setNeedsCode(false);
          void answer("APPROVE");
        }}
      />
    </View>
  );
}
