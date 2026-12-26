import { localized } from "@beavent/i18n";
import {
  Banner,
  Button,
  Divider,
  DualLine,
  EmptyState,
  Icon,
  IconButton,
  ListRow,
  Screen,
  SkeletonRows,
  Text,
  openWeb,
  useApp,
  webUrl,
  useToast,
} from "@beavent/native";
import { color, radius, space } from "@beavent/ui";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { Linking, Platform, Share, StyleSheet, View } from "react-native";

import { AddToCalendar } from "@/components/calendar/add-to-calendar";
import type { CalendarEvent } from "@/lib/calendar-event";
import { ReviewPrompt } from "@/components/reviews/review-prompt";
import { QrCode } from "@/components/wallet/qr-code";
import { directionsUrl, entryEnd, placeLine, safeJoinUrl } from "@/wallet/actions.ts";
import { outcome } from "@/wallet/api.ts";
import { eventWhen, momentText, placeText, shareMessage } from "@/wallet/format.ts";
import { canJoin, hasCode, passKind, placeOf, staleNotice } from "@/wallet/model.ts";
import { usePass, useSteps } from "@/wallet/use-pass.ts";
import { useBrightScreen } from "@/wallet/use-brightness.ts";

/**
 * The ticket pass (E-11), over the tab bar (DD3): the QR code large on the fixed light panel in both themes, the ticket
 * code under it for the door to read out, when and where, then what the person can do (give it to someone else).
 * Renders from the copy saved on the phone, so it opens with no connection; the server confirms it whenever it can, and a
 * ticket given away or taken back since is corrected the moment the phone is online. The screen is brightened while the
 * code is showing.
 */
export default function TicketPassScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, language, display, signedIn, api, colors } = useApp();
  const router = useRouter();
  const toast = useToast();
  const pass = usePass(id);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);
  const [joinNote, setJoinNote] = useState<{ tone: "info" | "danger"; text: string } | null>(null);
  const [openProblem, setOpenProblem] = useState<string | null>(null);

  const entry = pass.entry;
  const steps = useSteps(id, pass.now);
  const code = entry ? hasCode(entry, pass.now) : false;
  useBrightScreen(code);
  const shareEvent = () => {
    if (!entry) return;
    const { event: shared } = entry.ticket;
    void Share.share({
      message: shareMessage(
        t("eventPage.share.message", { title: shared.title }),
        shared,
        display,
        webUrl(`/${language}/e/${shared.organizerSlug}/${shared.eventSlug}`),
      ),
    }).catch(() => undefined);
  };
  // The share action is in the bar (Figma M-TK-08), once there is a ticket to name.
  const header = (
    <Stack.Screen
      options={{
        title: t("wallet.pass.title"),
        headerRight: entry
          ? () => (
              <IconButton
                icon="share"
                label={t("action.share")}
                variant="plain"
                onPress={shareEvent}
              />
            )
          : undefined,
      }}
    />
  );
  const leave = () => (router.canGoBack() ? router.back() : router.replace("/bookings"));

  if (signedIn === false) {
    return (
      <Screen edges={[]}>
        {header}
        <EmptyState
          title={t("events.tickets.signedOut")}
          body={t("bookings.signedOut.body")}
          action={{
            label: t("nav.signIn"),
            variant: "primary",
            onPress: () => router.push("/sign-in"),
          }}
        />
      </Screen>
    );
  }
  if (pass.gone) {
    return (
      <Screen edges={[]}>
        {header}
        <EmptyState
          title={t("events.ticket.unreachable.title")}
          body={t("events.ticket.unreachable.body")}
          action={{ label: t("events.ticket.back"), onPress: leave }}
        />
      </Screen>
    );
  }
  if (!entry) {
    return (
      <Screen edges={[]}>
        {header}
        {pass.loading ? (
          <SkeletonRows count={4} />
        ) : pass.offline ? (
          <EmptyState
            title={t("wallet.pass.notSaved.title")}
            body={t("wallet.pass.notSaved.body")}
            action={{ label: t("action.retry"), onPress: pass.refresh }}
          />
        ) : (
          <EmptyState
            title={t("events.ticket.loadError.title")}
            body={t("events.tickets.loadError.body")}
            action={{ label: t("action.retry"), onPress: pass.refresh }}
          />
        )}
      </Screen>
    );
  }

  const { ticket } = entry;
  const kind = passKind(ticket, pass.now);
  const { event } = ticket;
  const when = eventWhen(event, display);
  const venue = placeOf(ticket);
  const place = venue ? placeText(venue, language) : null;
  const upcoming = kind === "valid";
  const directions =
    upcoming && venue
      ? directionsUrl(
          venue,
          Platform.OS === "ios" ? "ios" : Platform.OS === "android" ? "android" : "other",
        )
      : null;
  const notice = staleNotice(
    { refreshed: pass.refreshed, savedAt: entry.checkedAt ?? null },
    pass.now,
  );
  const updated = entry.checkedAt !== undefined ? momentText(entry.checkedAt, display) : null;
  const waiting = ticket.transfer;

  async function cancelOffer() {
    if (!waiting) return;
    setBusy(true);
    setProblem(null);
    try {
      const { data } = await api.POST("/v1/me/ticket-transfers/{transferId}/cancel", {
        params: { path: { transferId: waiting.id } },
      });
      if (data) {
        pass.refresh();
        toast.show(t("events.transfer.cancelled"));
      } else setProblem(t("events.transfer.error.generic"));
    } catch {
      setProblem(t("events.transfer.offline"));
    } finally {
      setBusy(false);
    }
  }

  async function openUrl(url: string) {
    setOpenProblem(null);
    try {
      await Linking.openURL(url);
    } catch {
      setOpenProblem(t("wallet.pass.open.error"));
    }
  }

  const calendarEvent: CalendarEvent = {
    title: event.title,
    start: event.startsAt,
    end: entryEnd(ticket),
    location: placeLine(venue),
    details: t("wallet.pass.calendar.details", {
      type: localized(ticket.ticketType.name, language),
      serial: ticket.serial,
      order: ticket.orderNumber,
    }),
    url: webUrl(`/${language}/e/${event.organizerSlug}/${event.eventSlug}`),
    timeZone: event.timezone,
  };

  // The join link is asked for only when the person taps: it is never saved on the phone, never in a list, never logged.
  async function join() {
    setJoining(true);
    setJoinNote(null);
    try {
      const r = await outcome(() =>
        api.GET("/v1/me/tickets/{ticketId}/online", { params: { path: { ticketId: ticket.id } } }),
      );
      if (!r.ok) {
        setJoinNote({
          tone: "danger",
          text: t(
            r.kind === "notFound" ? "wallet.pass.join.unavailable" : "wallet.pass.join.error",
          ),
        });
        return;
      }
      const link = r.value.available ? safeJoinUrl(r.value.url) : null;
      if (!link) {
        setJoinNote({
          tone: "info",
          text: r.value.revealAt
            ? t("wallet.pass.join.soon", { time: momentText(r.value.revealAt, display) })
            : t("wallet.pass.join.unavailable"),
        });
        return;
      }
      if (r.value.instructions)
        setJoinNote({
          tone: "info",
          text: t("wallet.pass.join.instructions", { text: r.value.instructions }),
        });
      await openUrl(link);
    } finally {
      setJoining(false);
    }
  }

  return (
    <Screen edges={[]}>
      {header}
      {pass.offline || notice ? (
        <Banner tone={notice === "old" ? "warning" : "info"}>
          {[
            pass.offline
              ? t("events.ticket.offline")
              : t("wallet.stale.failed", { time: updated ?? "" }),
            notice === "old" ? t("wallet.stale.old") : null,
          ]
            .filter(Boolean)
            .join(" ")}
        </Banner>
      ) : null}

      <View style={{ gap: space[2] }}>
        <Text role="title1" accessibilityRole="header">
          {event.title}
        </Text>
        <DualLine value={when.date} />
        <DualLine value={when.time} />
      </View>

      {steps && kind === "valid" ? (
        // Ticket 1 of 2 (Figma M-TK-08): the arrows sit at the edges, their glyphs on the 16 px gutter.
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            marginHorizontal: -space[2],
          }}
        >
          <IconButton
            icon="chevronBack"
            label={t("wallet.pass.step.previous")}
            variant="plain"
            disabled={!steps.previous}
            onPress={() => steps.previous && router.replace(`/ticket/${steps.previous}`)}
          />
          <Text role="label" tone="muted" numeric accessibilityLiveRegion="polite">
            {t("wallet.pass.step", { n: steps.position, total: steps.total })}
          </Text>
          <IconButton
            icon="chevron"
            label={t("wallet.pass.step.next")}
            variant="plain"
            disabled={!steps.next}
            onPress={() => steps.next && router.replace(`/ticket/${steps.next}`)}
          />
        </View>
      ) : null}

      {canJoin(ticket, pass.now) ? (
        <View style={{ gap: space[3] }}>
          <Button
            variant="primary"
            label={t("wallet.pass.join")}
            loading={joining}
            disabled={pass.offline}
            onPress={() => void join()}
          />
          {joinNote ? <Banner tone={joinNote.tone}>{joinNote.text}</Banner> : null}
        </View>
      ) : null}

      {kind === "away" ? (
        <View style={{ gap: space[2] }}>
          <Text role="title2" accessibilityRole="header">
            {ticket.transferredAway?.toName
              ? t("events.ticket.away.title", { name: ticket.transferredAway.toName })
              : t("events.ticket.away.titleSomeone")}
          </Text>
          <Text role="body" tone="muted">
            {t("events.ticket.away.body")}
          </Text>
        </View>
      ) : kind === "taken" ? (
        <View style={{ gap: space[3] }}>
          <Banner tone="danger">
            {t(`events.ticket.void.${ticket.status as "REFUNDED" | "CANCELLED" | "VOID"}`)}.{" "}
            {t("events.ticket.noEntry")}
          </Banner>
          {/* The code is not drawn: only the serial, struck through, so nobody holds it up at a door. */}
          <View
            style={{
              gap: space[2],
              alignItems: "center",
              padding: space[5],
              borderRadius: radius.xl,
              backgroundColor: colors.surface,
            }}
          >
            <Text
              role="headline"
              tone="muted"
              numeric
              accessibilityLabel={`${t("events.ticket.serial")} ${ticket.serial}`}
              style={{ textDecorationLine: "line-through" }}
            >
              {ticket.serial}
            </Text>
            {ticket.voidedAt ? (
              <Text role="caption" tone="muted" style={{ textAlign: "center" }}>
                {t("events.ticket.switchedOff", { when: momentText(ticket.voidedAt, display) })}
              </Text>
            ) : null}
          </View>
          <Button
            variant="secondary"
            label={t("tickets.pass.viewOrder")}
            onPress={() => router.push(`/event-order/${ticket.orderId}`)}
          />
        </View>
      ) : kind === "over" ? (
        <View style={{ gap: space[2] }}>
          <Text role="title2" accessibilityRole="header">
            {t("wallet.pass.over.title")}
          </Text>
          <Text role="body" tone="muted">
            {t("wallet.pass.over.body")}
          </Text>
        </View>
      ) : (
        <View style={{ gap: space[4] }}>
          {ticket.used ? (
            <Banner tone="info">
              {t("events.ticket.used.title")}. {t("events.ticket.used.body")}
            </Banner>
          ) : null}
          {code ? (
            <View style={{ alignItems: "center", gap: space[4] }}>
              {/* Fixed light panel in both themes: a camera reads dark modules on a light ground. */}
              <View
                style={{
                  padding: space[4],
                  borderRadius: radius.xl,
                  backgroundColor: color.light.background,
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: color.light.border,
                }}
              >
                <QrCode
                  text={entry.qrSecret!}
                  label={t("wallet.pass.qr", { event: event.title })}
                />
              </View>
              <Text
                role="title2"
                numeric
                accessibilityLabel={`${t("events.ticket.serial")} ${ticket.serial}`}
              >
                {ticket.serial}
              </Text>
              <Text role="caption" tone="muted" style={{ textAlign: "center" }}>
                {t("wallet.pass.hint")}
                {waiting || ticket.transferBlocked ? "" : ` ${t("wallet.pass.giveHint")}`}
              </Text>
              <View style={{ gap: space[1], alignItems: "center" }}>
                <View style={{ flexDirection: "row", gap: space[1], alignItems: "center" }}>
                  <Icon name="check" size="sm" tone="success" />
                  <Text role="caption" tone="muted">
                    {t("wallet.pass.availableOffline")}
                  </Text>
                </View>
                {updated ? (
                  <Text role="caption" tone="muted">
                    {t("wallet.pass.updated", { time: updated })}
                  </Text>
                ) : null}
              </View>
            </View>
          ) : (
            <View style={{ gap: space[3] }}>
              <Banner tone="info">{t("wallet.pass.unavailable")}</Banner>
              <Text role="title2" numeric>
                {ticket.serial}
              </Text>
              <Text role="caption" tone="muted">
                {t("events.ticket.serialHint")}
              </Text>
            </View>
          )}
        </View>
      )}

      <View style={{ marginHorizontal: -space[4] }}>
        <ListRow
          title={localized(ticket.ticketType.name, language)}
          subtitle={t("events.ticket.type")}
        />
        {ticket.holderName ? (
          <>
            <Divider />
            <ListRow title={ticket.holderName} subtitle={t("events.ticket.holder")} />
          </>
        ) : null}
        <Divider />
        <ListRow title={ticket.serial} subtitle={t("events.ticket.serial")} />
        {place ? (
          <>
            <Divider />
            <ListRow
              title={place.name}
              subtitle={place.details || undefined}
              accessibilityLabel={`${t("wallet.pass.where")}: ${place.name}. ${place.details}`}
            />
          </>
        ) : null}
        <Divider />
        <ListRow
          title={t("events.ticket.order", { number: ticket.orderNumber })}
          chevron
          onPress={() => router.push(`/event-order/${ticket.orderId}`)}
        />
        <ReviewPrompt eventId={event.eventId} state={ticket.review?.state} leadingDivider />
        {directions ? (
          <>
            <Divider />
            <ListRow
              title={t("wallet.pass.directions")}
              chevron
              onPress={() => void openUrl(directions)}
            />
          </>
        ) : null}
        {upcoming ? (
          <>
            <Divider />
            <AddToCalendar event={calendarEvent} calendarPath={ticket.calendarPath}>
              {(open) => <ListRow title={t("wallet.pass.calendar")} chevron onPress={open} />}
            </AddToCalendar>
          </>
        ) : null}
      </View>
      {openProblem ? <Banner tone="danger">{openProblem}</Banner> : null}

      {kind === "valid" ? (
        waiting ? (
          <View style={{ gap: space[3] }}>
            <Text role="title2" accessibilityRole="header">
              {t("events.transfer.sent.title", { to: waiting.to })}
            </Text>
            <Text role="body" tone="muted">
              {t("events.transfer.sent.body", { time: momentText(waiting.expiresAt, display) })}
            </Text>
            {problem ? <Banner tone="danger">{problem}</Banner> : null}
            <Button
              flush
              variant="destructiveTertiary"
              label={t("events.transfer.cancel")}
              loading={busy}
              onPress={() => void cancelOffer()}
            />
          </View>
        ) : ticket.transferBlocked ? (
          ticket.transferBlocked === "USED" || ticket.transferBlocked === "NOT_VALID" ? null : (
            <Text role="caption" tone="muted">
              {t(`events.transfer.blocked.${ticket.transferBlocked}`)}
            </Text>
          )
        ) : (
          <View style={{ gap: space[2] }}>
            <Button
              variant="secondary"
              label={t("events.transfer.action")}
              disabled={pass.offline}
              onPress={() => router.push(`/ticket/${ticket.id}/give`)}
            />
            {pass.offline ? (
              <Text role="caption" tone="muted">
                {t("events.transfer.offline")}
              </Text>
            ) : null}
          </View>
        )
      ) : null}

      <Button
        flush
        variant="tertiary"
        label={t("events.ticket.event")}
        onPress={() => void openWeb(`/${language}/e/${event.organizerSlug}/${event.eventSlug}`)}
      />
    </Screen>
  );
}
