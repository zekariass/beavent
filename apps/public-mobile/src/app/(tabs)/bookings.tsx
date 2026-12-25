import type { Schemas } from "@beavent/api-client";
import { formatDualDate, formatDualTime } from "@beavent/calendar";
import {
  Banner,
  Button,
  Chip,
  Divider,
  EmptyState,
  ListRow,
  Section,
  Screen,
  ScopeTabs,
  ScreenTitle,
  SkeletonRows,
  Text,
  useApp,
} from "@beavent/native";
import { space } from "@beavent/ui";
import { pick, waitlistWhen } from "@beavent/venue";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";

import { InlineSignIn } from "@/components/account/inline-sign-in";
import { EventWaitlistSection } from "@/components/tickets/event-waitlist-section";
import { QuotesScope } from "@/components/vendors/quotes-scope";
import { isUpcoming, VendorBookingsSection } from "@/components/vendors/vendor-bookings-section";
import { TicketsSection } from "@/components/wallet/tickets-section";
import { activeEntry } from "@/hooks/use-event-waitlist";
import { useMenuNames } from "@/hooks/use-menu-names";
import { KEEP } from "@/lib/offline-cache.ts";
import { offlineCache } from "@/lib/offline.ts";
import { momentText } from "@/wallet/format.ts";
import { useMyQuotes, useMyVendorBookings } from "@/vendors/use-quotes";
import { splitTickets } from "@/wallet/model.ts";
import { useWallet } from "@/wallet/use-wallet.ts";

const UPCOMING = new Set(["REQUESTED", "PENDING_PAYMENT", "CONFIRMED", "ARRIVED", "IN_PROGRESS"]);

/**
 * Bookings (C-4): what the person has booked or bought. Upcoming and past, in two parts: tickets to events (offers sent
 * to them first; kept on the phone so they open with no connection; a row opens the ticket pass) and appointments,
 * grouped by day in the reader's calendar (a row opens the detail, S-11). Signed out: the explanation and sign-in.
 * Refreshes whenever the tab comes into view.
 */
export default function BookingsScreen() {
  const { t, signedIn, api, language, display } = useApp();
  const router = useRouter();
  const [past, setPast] = useState(false);
  // Event services: what was booked, and the quotes still being decided (a second scope, V-05).
  const [scope, setScope] = useState<"bookings" | "quotes">("bookings");
  const { quotes, reload: reloadQuotes } = useMyQuotes();
  const vendorBookings = useMyVendorBookings();
  const [items, setItems] = useState<Schemas["MyAppointment"][] | null | "error">(null);
  // The appointments request got no answer at all (no connection), as opposed to the server refusing.
  const [unreachable, setUnreachable] = useState(false);
  // The last upcoming appointments that were loaded, for a phone with no connection.
  const [cached, setCached] = useState<{
    items: Schemas["MyAppointment"][];
    savedAt: number;
  } | null>(null);
  const [waitlists, setWaitlists] = useState<Schemas["WaitlistEntry"][]>([]);
  // Places on events' waitlists that still count, and the "remind me" still to be sent.
  const [eventWaitlists, setEventWaitlists] = useState<Schemas["EventWaitlistEntry"][]>([]);
  const [reminders, setReminders] = useState<Schemas["EventReminder"][]>([]);
  // When the list was fetched: what counts as upcoming is decided then, not on every render.
  const [fetchedAt, setFetchedAt] = useState(0);
  const wallet = useWallet();
  const { refresh: refreshWallet } = wallet;
  const [attempt, setAttempt] = useState(0);
  const reload = () => {
    setItems(null);
    setAttempt((n) => n + 1);
  };

  useFocusEffect(
    useCallback(() => {
      if (!signedIn) return;
      void attempt; // a retry asks again; the dependency is the point
      refreshWallet();
      let cancelled = false;
      api
        .GET("/v1/me/appointments")
        .then(({ data }) => {
          if (cancelled) return;
          const now = Date.now();
          setFetchedAt(now);
          setUnreachable(false);
          setItems(data?.items ?? "error");
          if (data)
            void offlineCache.write(
              "appointments",
              data.items
                .filter((a) => UPCOMING.has(a.status) && new Date(a.end).getTime() > now)
                .sort((a, b) => a.start.localeCompare(b.start))
                .slice(0, KEEP),
              now,
            );
        })
        .catch(() => {
          if (cancelled) return;
          setFetchedAt(Date.now());
          setUnreachable(true);
          setItems("error");
          void offlineCache
            .read<Schemas["MyAppointment"][]>("appointments")
            .then((c) => !cancelled && c && setCached({ items: c.value, savedAt: c.savedAt }));
        });
      api
        .GET("/v1/me/waitlist")
        .then(({ data }) => !cancelled && setWaitlists(data?.items ?? []))
        .catch(() => undefined);
      api
        .GET("/v1/me/event-waitlist")
        .then(
          ({ data }) => !cancelled && setEventWaitlists((data?.items ?? []).filter(activeEntry)),
        )
        .catch(() => undefined);
      api
        .GET("/v1/me/event-reminders")
        .then(
          ({ data }) =>
            !cancelled && setReminders((data?.items ?? []).filter((r) => r.status === "ACTIVE")),
        )
        .catch(() => undefined);
      return () => {
        cancelled = true;
      };
    }, [api, signedIn, refreshWallet, attempt]),
  );

  // With no connection the upcoming appointments of the last visit are shown, with a note saying so (past ones are not kept).
  const offlineCopy = items === "error" && unreachable && cached && !past ? cached : null;
  const list = Array.isArray(items) ? items : (offlineCopy?.items ?? []);
  const shown = list
    .filter((a) => (UPCOMING.has(a.status) && new Date(a.end).getTime() > fetchedAt) !== past)
    .sort((a, b) => (past ? b.start.localeCompare(a.start) : a.start.localeCompare(b.start)));
  const tickets =
    splitTickets(wallet.entries, past, wallet.now).length + (past ? 0 : wallet.offers.length);
  const vendorShown = (vendorBookings?.items ?? []).filter(
    (b) => isUpcoming(b, vendorBookings!.at) !== past,
  );
  const names = useMenuNames(shown.flatMap((a) => (a.place ? [a.place] : [])));
  // Each day with both calendars (DD7): the reader's first, the other under it.
  const days = new Map<string, { secondary: string; items: Schemas["MyAppointment"][] }>();
  for (const a of shown) {
    const date = formatDualDate(a.start, { ...display, timeZone: a.timezone }, { weekday: true });
    const day = days.get(date.primary);
    if (day) day.items.push(a);
    else days.set(date.primary, { secondary: date.secondary, items: [a] });
  }

  return (
    <Screen inTabs>
      <ScreenTitle>{t("nav.bookings")}</ScreenTitle>
      {signedIn ? (
        <ScopeTabs
          label={t("eventServices.scope.label")}
          value={scope}
          onChange={setScope}
          tabs={[
            { value: "bookings", label: t("eventServices.scope.bookings") },
            {
              value: "quotes",
              label:
                quotes.status === "ready" && quotes.count > 0
                  ? t("eventServices.scope.quotes", { count: quotes.count })
                  : t("eventServices.scope.quotesNone"),
            },
          ]}
        />
      ) : null}
      {signedIn === null ? (
        <SkeletonRows />
      ) : !signedIn ? (
        <InlineSignIn title={t("bookings.signedOut.title")} body={t("bookings.signedOut.body")} />
      ) : scope === "quotes" ? (
        <QuotesScope quotes={quotes} onRetry={reloadQuotes} />
      ) : (
        <>
          <View style={{ flexDirection: "row", gap: space[2] }}>
            <Chip
              label={t("account.bookings.upcoming")}
              selected={!past}
              onPress={() => setPast(false)}
            />
            <Chip
              label={t("account.bookings.past")}
              selected={past}
              onPress={() => setPast(true)}
            />
          </View>
          {/* One "Try again" for the whole page: the appointments' one below also asks for the tickets again. */}
          <TicketsSection wallet={wallet} past={past} retry={items !== "error"} />
          {vendorBookings ? (
            <VendorBookingsSection
              bookings={vendorBookings.items}
              past={past}
              now={vendorBookings.at}
            />
          ) : null}
          {items === "error" ? (
            // Tickets above still show from the phone; only the appointments could not be loaded.
            <View style={{ gap: space[3] }}>
              <Banner
                tone={unreachable ? "warning" : "danger"}
                icon={unreachable ? "wifiOff" : undefined}
              >
                {offlineCopy
                  ? t("bookings.offline.cached", { time: momentText(offlineCopy.savedAt, display) })
                  : unreachable
                    ? t("bookings.offline")
                    : t("error.generic")}
              </Banner>
              <Button variant="secondary" label={t("action.retry")} onPress={reload} />
            </View>
          ) : null}
          {items === "error" && !offlineCopy ? null : items === null ? (
            <SkeletonRows />
          ) : shown.length === 0 ? (
            tickets > 0 ||
            vendorShown.length > 0 ||
            !wallet.settled ||
            (!past && (eventWaitlists.length > 0 || reminders.length > 0)) ? null : (
              <View style={{ gap: space[4] }}>
                <EmptyState
                  title={past ? t("account.bookings.emptyPast") : t("bookings.empty.title")}
                  body={past ? undefined : t("bookings.empty.body")}
                  action={
                    past
                      ? undefined
                      : {
                          label: t("bookings.empty.explore"),
                          variant: "primary",
                          onPress: () => router.navigate("/"),
                        }
                  }
                />
                {past ? null : (
                  <Text role="label" tone="muted">
                    {t("bookings.empty.sameNumber")}
                  </Text>
                )}
              </View>
            )
          ) : (
            [...days.entries()].map(([day, { secondary, items: group }]) => (
              <View key={day} style={{ gap: space[1] }}>
                <Text role="title2" accessibilityRole="header">
                  {day}
                </Text>
                <Text role="caption" tone="muted">
                  {secondary}
                </Text>
                <View style={{ marginHorizontal: -space[4] }}>
                  {group.map((a, k) => {
                    const time = formatDualTime(a.start, { ...display, timeZone: a.timezone });
                    return (
                      <View key={a.id}>
                        {k > 0 && <Divider />}
                        <ListRow
                          title={a.items
                            .map((i) => names.get(i.variantId)?.service ?? i.serviceName)
                            .join(", ")}
                          subtitle={[
                            a.place?.businessName,
                            `${time.primary} (${time.secondary})`,
                            // A payment that is due says so at the end of the row, so the status is not told twice.
                            a.status !== "CONFIRMED" && a.status !== "PENDING_PAYMENT"
                              ? t(`status.${a.status}`)
                              : undefined,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                          trailing={
                            a.status === "PENDING_PAYMENT" ? t("payment.dueNow") : undefined
                          }
                          trailingTone="warning"
                          chevron
                          onPress={() => router.push(`/appointment/${a.id}`)}
                        />
                      </View>
                    );
                  })}
                </View>
              </View>
            ))
          )}
          {!past ? <EventWaitlistSection entries={eventWaitlists} reminders={reminders} /> : null}
          {!past && waitlists.length > 0 ? (
            <Section title={t("waitlist.section")}>
              <View style={{ marginHorizontal: -space[4] }}>
                {waitlists.map((w, k) => (
                  <View key={w.id}>
                    {k > 0 && <Divider />}
                    <ListRow
                      title={[pick(w.serviceName, language), w.place?.businessName]
                        .filter(Boolean)
                        .join(" · ")}
                      subtitle={`${waitlistWhen(w.days, w.parts, language, t)} · ${
                        w.offer ? t("waitlist.offered") : t("waitlist.waiting")
                      }`}
                      chevron
                      onPress={() => router.push(`/waitlist/${w.id}`)}
                    />
                  </View>
                ))}
              </View>
            </Section>
          ) : null}
        </>
      )}
    </Screen>
  );
}
