import { problemMessage } from "@beavent/i18n";
import type { Schemas } from "@beavent/api-client";
import {
  ActionBar,
  Banner,
  BottomSheet,
  Button,
  DualLine,
  Row,
  Rows,
  Screen,
  ScreenScroll,
  Section,
  StatusLabel,
  Text,
  TextField,
  useApp,
  useToast,
} from "@beavent/native";
import { space } from "@beavent/ui";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";

import { useNow } from "@/door/use-now";
import { useVendorFormat } from "@/components/vendors/format";
import { allowed, Blocked, RemoteGate } from "@/components/vendors/states";
import { useRemote, useVendorWorkspace } from "@/hooks/use-vendor";
import { canQuote, leadStatus, replyLabel } from "@/logic/vendors";

/**
 * One quote request: who asked and for what, their notes, the quote already sent (if any), and the two answers: send a
 * quote (V-09) or decline with a reason the customer is told. Opening it marks it seen (the API does that).
 */
export default function RequestScreen() {
  const { leadId } = useLocalSearchParams<{ leadId: string }>();
  const { t, api } = useApp();
  const workspace = useVendorWorkspace();
  const orgId = workspace.state === "ready" ? workspace.orgId : null;
  const [remote, reload] = useRemote<Schemas["Lead"]>(
    useCallback(async () => {
      if (!orgId) return null;
      return api.GET("/v1/orgs/{orgId}/quote-requests/{leadId}", {
        params: { path: { orgId, leadId: leadId! } },
      });
    }, [api, orgId, leadId]),
  );
  const title = t("vendorConsole.request.title");
  if (!allowed(workspace, "quotes"))
    return <Blocked workspace={workspace} need="quotes" title={title} />;
  return (
    <Screen edges={[]} scroll={false}>
      <Stack.Screen options={{ title }} />
      <RemoteGate remote={remote} reload={reload}>
        {(lead) => <Detail orgId={workspace.orgId} lead={lead} />}
      </RemoteGate>
    </Screen>
  );
}

function Detail({ orgId, lead }: { orgId: string; lead: Schemas["Lead"] }) {
  const { t, api, language } = useApp();
  const router = useRouter();
  const toast = useToast();
  const f = useVendorFormat();
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const now = useNow(60_000);
  const status = leadStatus(lead);
  const reply = replyLabel(lead, now);
  const quote = lead.quote;

  async function decline() {
    setBusy(true);
    setError(null);
    try {
      const { response, error: problem } = await api.POST(
        "/v1/orgs/{orgId}/quote-requests/{leadId}/decline",
        {
          params: { path: { orgId, leadId: lead.id } },
          body: reason.trim() ? { reason: reason.trim() } : {},
        },
      );
      if (response.ok) {
        setDeclining(false);
        toast.show(t("vendorConsole.decline.done"));
        router.back();
      } else
        setError(
          problemMessage(problem, t, { language, fallback: t("vendorConsole.decline.error") }),
        );
    } catch {
      setError(t("error.offline"));
    }
    setBusy(false);
  }

  return (
    <>
      <ScreenScroll top>
        <View style={{ gap: space[2] }}>
          <Text role="headline" accessibilityRole="header">
            {`${f.eventType(lead.eventType)} \u00B7 ${f.guests(lead.guests)}`}
          </Text>
          <View style={{ flexDirection: "row", gap: space[2], flexWrap: "wrap" }}>
            <StatusLabel tone={status.tone} label={t(status.key)} />
            {reply ? (
              <StatusLabel
                tone={reply === "late" ? "danger" : "warning"}
                label={t(
                  reply === "late" ? "vendorConsole.reply.late" : "vendorConsole.reply.today",
                )}
              />
            ) : null}
          </View>
        </View>
        {lead.status === "DECLINED" && lead.declineReason ? (
          <Banner tone="info">
            {t("vendorConsole.request.declined", { reason: lead.declineReason })}
          </Banner>
        ) : null}
        <Section title={t("vendorConsole.request.details")}>
          <Rows>
            <Row
              title={t("vendorConsole.request.customer")}
              trailing={lead.customerName}
              trailingTone="strong"
            />
            <Row
              title={t("vendorConsole.request.date")}
              trailing={<Dual value={f.shortDay(lead.eventOn)} />}
            />
            <Row
              title={t("vendorConsole.request.place")}
              subtitle={lead.area}
              trailing={<End text={lead.place} />}
            />
            <Row
              title={t("vendorConsole.request.budget")}
              trailing={lead.budget ? f.money(lead.budget) : t("vendorConsole.noBudgetShort")}
              trailingTone="strong"
            />
            <Row
              title={t("vendorConsole.request.asked")}
              trailing={<Dual value={f.at(lead.createdAt, lead.timezone)} />}
            />
            {lead.status === "NEW" ? (
              <Row
                title={t("vendorConsole.request.replyBy")}
                trailing={<Dual value={f.at(lead.replyBy, lead.timezone)} />}
              />
            ) : null}
            {lead.otherVendors > 0 ? (
              <Row title={t("vendorConsole.request.others", { count: lead.otherVendors })} />
            ) : null}
          </Rows>
        </Section>
        {lead.notes ? (
          <Section title={t("vendorConsole.request.notes")}>
            <Text role="body">{`\u201C${lead.notes}\u201D`}</Text>
          </Section>
        ) : null}
        {quote ? (
          <Section title={t("vendorConsole.request.yourQuote")}>
            <Rows>
              <Row
                title={quote.description}
                subtitle={t(`vendorConsole.quote.status.${quote.status}`)}
              />
              <Row
                title={t("vendorConsole.quote.total")}
                trailing={f.money(quote.total)}
                trailingTone="strong"
              />
              <Row
                title={t("vendorConsole.quote.deposit", { percent: quote.depositPercent })}
                trailing={f.money(quote.deposit)}
              />
              {quote.youGet ? (
                <Row title={t("vendorConsole.quote.youGet")} trailing={f.money(quote.youGet)} />
              ) : null}
            </Rows>
          </Section>
        ) : null}
        {lead.booking ? (
          <Rows>
            <Row
              title={t("vendorConsole.request.openBooking")}
              chevron
              onPress={() => router.push(`/vendors/booking/${lead.booking!.id}`)}
            />
          </Rows>
        ) : null}
      </ScreenScroll>
      {canQuote(lead) ? (
        <ActionBar
          primary={{
            label: t(quote ? "vendorConsole.request.sendNew" : "vendorConsole.request.send"),
            onPress: () => router.push(`/vendors/quote/${lead.id}`),
          }}
          secondary={{
            label: t("vendorConsole.request.decline"),
            onPress: () => setDeclining(true),
          }}
        />
      ) : null}
      <BottomSheet
        visible={declining}
        onClose={() => setDeclining(false)}
        title={t("vendorConsole.decline.title")}
        closeLabel={t("vendorConsole.close")}
        footer={
          <Button
            block
            variant="destructive"
            loading={busy}
            label={t("vendorConsole.decline.confirm")}
            onPress={() => void decline()}
          />
        }
      >
        <View style={{ gap: space[3] }}>
          <Text role="body" tone="muted">
            {t(quote ? "vendorConsole.decline.bodyQuoted" : "vendorConsole.decline.body")}
          </Text>
          <TextField
            label={t("vendorConsole.decline.reason")}
            helper={t("vendorConsole.decline.reasonHelper")}
            value={reason}
            onChangeText={setReason}
            maxLength={500}
            multiline
          />
          {error ? <Banner tone="danger">{error}</Banner> : null}
        </View>
      </BottomSheet>
    </>
  );
}

/** A value at the end of a row: the person's own calendar or clock first, the other muted underneath. */
function Dual({ value }: { value: { primary: string; secondary: string } }) {
  return (
    <View style={{ alignItems: "flex-end", maxWidth: "55%" }}>
      <DualLine value={value} role="bodyStrong" />
    </View>
  );
}

function End({ text }: { text: string }) {
  return (
    <View style={{ maxWidth: "55%" }}>
      <Text role="bodyStrong" style={{ textAlign: "right" }}>
        {text}
      </Text>
    </View>
  );
}
