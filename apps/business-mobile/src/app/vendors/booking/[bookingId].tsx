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
  stepUpRequired,
  useApp,
  useToast,
} from "@beavent/native";
import { space } from "@beavent/ui";
import { dualInline } from "@beavent/venue";
import { Stack, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { Linking, View } from "react-native";

import { useGuarded, type Attempt } from "@/components/guarded";
import { useVendorFormat } from "@/components/vendors/format";
import { allowed, Blocked, RemoteGate } from "@/components/vendors/states";
import { useRemote, useVendorWorkspace } from "@/hooks/use-vendor";
import {
  bookingActions,
  bookingStatus,
  restLineKey,
  todayIn,
  type VendorRights,
} from "@/logic/vendors";

type Booking = Schemas["VendorBooking"];

/** The booking is found in the lists (the console API has no single-booking call: a gap recorded in the report). */
const PAGES = 4;

/**
 * One booking: the customer, the day, what was agreed and where the payment stands (deposit paid through Beavent, the
 * rest due on a date, settled directly or online). The rest paid directly is recorded here (audited); cancelling gives
 * everything paid back, needs `refunds.create`, and asks for a one-time code above the refund threshold.
 */
export default function BookingScreen() {
  const { bookingId } = useLocalSearchParams<{ bookingId: string }>();
  const { t, api } = useApp();
  const workspace = useVendorWorkspace();
  const orgId = workspace.state === "ready" ? workspace.orgId : null;
  const [remote, reload, set] = useRemote<Booking>(
    useCallback(async () => {
      if (!orgId) return null;
      let last: { response: { status: number } } | null = null;
      for (const when of ["upcoming", "past"] as const) {
        let cursor: string | undefined;
        for (let page = 0; page < PAGES; page += 1) {
          const answer = await api.GET("/v1/orgs/{orgId}/vendor-bookings", {
            params: { path: { orgId }, query: { when, limit: 50, ...(cursor ? { cursor } : {}) } },
          });
          last = answer;
          if (!answer.data) return { data: undefined, response: answer.response };
          const found = answer.data.items.find((b) => b.id === bookingId);
          if (found) return { data: found, response: answer.response };
          cursor = answer.data.page.nextCursor ?? undefined;
          if (!cursor) break;
        }
      }
      return { data: undefined, response: { status: last ? 404 : 500 } };
    }, [api, orgId, bookingId]),
  );
  const title = t("vendorConsole.booking.title");
  if (!allowed(workspace, "quotes"))
    return <Blocked workspace={workspace} need="quotes" title={title} />;
  return (
    <Screen edges={[]} scroll={false}>
      <Stack.Screen options={{ title }} />
      <RemoteGate remote={remote} reload={reload} rows={5}>
        {(booking) => (
          <Detail
            orgId={workspace.orgId}
            rights={workspace.rights}
            booking={booking}
            onChanged={set}
          />
        )}
      </RemoteGate>
    </Screen>
  );
}

function Detail({
  orgId,
  rights,
  booking,
  onChanged,
}: {
  orgId: string;
  rights: VendorRights;
  booking: Booking;
  onChanged: (booking: Booking) => void;
}) {
  const { t, api, language } = useApp();
  const toast = useToast();
  const f = useVendorFormat();
  const status = bookingStatus(booking);
  const actions = bookingActions(booking, rights, todayIn(booking.timezone));
  const [recording, setRecording] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function recordRest() {
    setBusy(true);
    setError(null);
    try {
      const { data, error: problem } = await api.POST(
        "/v1/orgs/{orgId}/vendor-bookings/{bookingId}/balance-received",
        { params: { path: { orgId, bookingId: booking.id } } },
      );
      if (data) {
        setRecording(false);
        onChanged(data);
        toast.show(t("vendorConsole.rest.done"));
      } else
        setError(problemMessage(problem, t, { language, fallback: t("vendorConsole.rest.error") }));
    } catch {
      setError(t("error.offline"));
    }
    setBusy(false);
  }

  const cancel = useGuarded(
    useCallback(async (): Promise<Attempt> => {
      const { data, error: problem } = await api.POST(
        "/v1/orgs/{orgId}/vendor-bookings/{bookingId}/cancel",
        {
          params: { path: { orgId, bookingId: booking.id } },
          body: reason.trim() ? { reason: reason.trim() } : {},
        },
      );
      if (data) {
        onChanged(data);
        return { ok: true };
      }
      if (stepUpRequired(problem)) return { ok: false, stepUp: true };
      return {
        ok: false,
        error: problemMessage(problem, t, { language, fallback: t("vendorConsole.cancel.error") }),
      };
    }, [api, orgId, booking.id, reason, onChanged, t, language]),
    () => {
      setCancelling(false);
      toast.show(t("vendorConsole.cancel.done"));
    },
    t("vendorConsole.cancel.stepUp"),
  );

  const day = f.shortDay(booking.eventOn);
  // Not due once the booking is cancelled (docs/11 §4), else how it was settled or the day it is due by.
  const restLine = t(restLineKey(booking), { date: dualInline(f.shortDay(booking.balanceDueOn)) });

  return (
    <>
      <ScreenScroll top>
        <View style={{ gap: space[2] }}>
          <Text role="headline" accessibilityRole="header">
            {booking.customerName ?? booking.description}
          </Text>
          <StatusLabel tone={status.tone} label={t(status.key)} />
        </View>
        {booking.status === "HELD" ? (
          <Banner tone="info" icon="timer">
            {t("vendorConsole.booking.heldNote")}
          </Banner>
        ) : null}
        {booking.status === "CANCELLED" ? (
          <Banner tone="danger">
            {t(`vendorConsole.booking.cancelledBy.${booking.cancelledBy ?? "SYSTEM"}`)}
            {booking.cancelReason ? ` ${booking.cancelReason}` : ""}
            {booking.refund && booking.refund.state !== "NONE"
              ? ` ${t("vendorConsole.booking.refund", { amount: f.money(booking.refund.amount), state: t(`vendorConsole.booking.refundState.${booking.refund.state}`) })}`
              : ""}
          </Banner>
        ) : null}
        <Section title={t("vendorConsole.booking.event")}>
          <Rows>
            <Row
              title={t("vendorConsole.request.date")}
              trailing={
                <View style={{ alignItems: "flex-end", maxWidth: "60%" }}>
                  <DualLine value={day} role="bodyStrong" />
                </View>
              }
            />
            {booking.guests ? (
              <Row
                title={t("vendorConsole.booking.guests")}
                trailing={String(booking.guests)}
                trailingTone="strong"
              />
            ) : null}
            {booking.place ? (
              <Row title={t("vendorConsole.request.place")} subtitle={booking.place} />
            ) : null}
            <Row title={t("vendorConsole.booking.agreed")} subtitle={booking.description} />
            {booking.customerPhone ? (
              <Row
                title={booking.customerPhone}
                subtitle={t("vendorConsole.booking.call")}
                chevron
                accessibilityLabel={`${t("vendorConsole.booking.call")} ${booking.customerPhone}`}
                onPress={() => void Linking.openURL(`tel:${booking.customerPhone}`)}
              />
            ) : null}
          </Rows>
        </Section>
        <Section title={t("vendorConsole.booking.payment")}>
          <Rows>
            <Row
              title={t("vendorConsole.quote.total")}
              trailing={f.money(booking.total)}
              trailingTone="strong"
            />
            <Row
              title={t("vendorConsole.booking.depositPaid")}
              subtitle={t("vendorConsole.booking.throughBeavent")}
              trailing={f.money(booking.paid)}
            />
            <Row
              title={t("vendorConsole.booking.rest")}
              subtitle={restLine}
              trailing={f.money(booking.balance)}
            />
            <Row
              title={t("vendorConsole.booking.freeCancel", {
                date: dualInline(f.shortDay(booking.freeCancelOn)),
              })}
            />
          </Rows>
        </Section>
        {error && !recording ? <Banner tone="danger">{error}</Banner> : null}
        {actions.cancel ? (
          <View style={{ alignItems: "flex-start" }}>
            <Button
              flush
              variant="destructiveTertiary"
              label={t("vendorConsole.cancel.action")}
              onPress={() => setCancelling(true)}
            />
          </View>
        ) : null}
      </ScreenScroll>
      {actions.recordRest ? (
        <ActionBar
          primary={{
            label: t("vendorConsole.rest.action"),
            onPress: () => {
              setError(null);
              setRecording(true);
            },
          }}
        />
      ) : null}
      <BottomSheet
        visible={recording}
        onClose={() => setRecording(false)}
        title={t("vendorConsole.rest.title")}
        closeLabel={t("vendorConsole.close")}
        footer={
          <Button
            block
            loading={busy}
            label={t("vendorConsole.rest.confirm")}
            onPress={() => void recordRest()}
          />
        }
      >
        <View style={{ gap: space[3] }}>
          <Text role="body">
            {t("vendorConsole.rest.body", {
              name: booking.customerName ?? "",
              amount: f.money(booking.balance),
            })}
          </Text>
          <Text role="bodySmall" tone="muted">
            {t("vendorConsole.rest.audit")}
          </Text>
          {error ? <Banner tone="danger">{error}</Banner> : null}
        </View>
      </BottomSheet>
      <BottomSheet
        visible={cancelling && !cancel.needsCode}
        onClose={() => setCancelling(false)}
        title={t("vendorConsole.cancel.title")}
        closeLabel={t("vendorConsole.close")}
        footer={
          <Button
            block
            variant="destructive"
            loading={cancel.busy}
            label={t("vendorConsole.cancel.confirm")}
            onPress={() => void cancel.run()}
          />
        }
      >
        <View style={{ gap: space[3] }}>
          <Text role="body">
            {t("vendorConsole.cancel.body", { amount: f.money(booking.paid) })}
          </Text>
          <TextField
            label={t("vendorConsole.cancel.reason")}
            helper={t("vendorConsole.cancel.reasonHelper")}
            value={reason}
            onChangeText={setReason}
            maxLength={500}
            multiline
          />
          {cancel.error ? <Banner tone="danger">{cancel.error}</Banner> : null}
        </View>
      </BottomSheet>
      {cancel.sheet}
    </>
  );
}
