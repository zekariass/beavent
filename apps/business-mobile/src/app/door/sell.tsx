import type { Schemas } from "@beavent/api-client";
import { randomId } from "@beavent/api-client";
import {
  Banner,
  EmptyState,
  Screen,
  ScreenScroll,
  Section,
  SignInPanel,
  SkeletonRows,
  Text,
  TextField,
  useApp,
  ActionBar,
} from "@beavent/native";
import { parsePhone } from "@beavent/i18n";
import { space } from "@beavent/ui";
import { price } from "@beavent/venue";
import { Stack, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { View } from "react-native";

import {
  DrawerClosed,
  FAILURE_KEYS,
  SaleContext,
  SoldView,
  TicketPicker,
  type Menu,
  type Sold,
} from "@/components/door/sell";
import { ConnectionLine } from "@/components/door/status";
import { useDoor } from "@/door/provider";
import { minorOrZero } from "@/lib/money";

type Box =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "offline" }
  | { kind: "noAccess" }
  | { kind: "notOnSale" }
  | { kind: "ready"; orgId: string; menu: Menu };

type Quote = Schemas["EventQuote"];

/**
 * Sell tickets at the door (plan 7.5, B-3): the staff member signs in (their own account, not the phone's credential),
 * the app finds the business of this event among theirs, shows the tickets of the date being worked with their prices
 * and what is left, takes the cash and shows the codes of the tickets. One primary action: take the money. The sale
 * carries a key, so a retry after a lost answer sells nothing twice.
 */
export default function SellScreen() {
  const { api, t, language, signedIn } = useApp();
  const door = useDoor();
  // Opened from the event's screen it names its business, event and date; from the paired phone's home it is the phone's.
  const named = useLocalSearchParams<{ orgId?: string; eventId?: string; d?: string }>();
  const eventId = named.eventId ?? door.event?.id;
  const occurrenceId = named.d ?? door.device?.occurrenceId ?? door.occurrence?.id;
  const [box, setBox] = useState<Box>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  // The price of exactly the tickets in `forItems`: a quote for other tickets is not shown.
  const [quoted, setQuoted] = useState<{ forItems: string; quote: Quote | "error" } | null>(null);
  const [cash, setCash] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [float, setFloat] = useState("0");
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<keyof typeof FAILURE_KEYS | null>(null);
  const [sold, setSold] = useState<Sold | null>(null);
  const key = useRef<{ signature: string; id: string } | null>(null);

  // Which business is this event of? The phone knows the event, not its business: ask the ones this person belongs to.
  useEffect(() => {
    if (!signedIn || !eventId) return;
    let cancelled = false;
    void (async () => {
      try {
        // The business is named when the screen was opened from the event; the paired phone asks the ones the person has.
        let orgIds: string[];
        if (named.orgId) orgIds = [named.orgId];
        else {
          const { data: me } = await api.GET("/v1/me");
          orgIds = (me?.memberships ?? []).map((m) => m.orgId);
        }
        let denied = false;
        for (const orgId of orgIds) {
          const { data, response } = await api.GET("/v1/orgs/{orgId}/events/{eventId}/box-office", {
            params: {
              path: { orgId, eventId },
              query: occurrenceId ? { occurrenceId } : {},
            },
          });
          if (cancelled) return;
          if (data) return setBox({ kind: "ready", orgId, menu: data });
          if (response.status === 409) return setBox({ kind: "notOnSale" });
          if (response.status === 403) denied = true;
        }
        if (!cancelled) setBox({ kind: denied ? "noAccess" : "noAccess" });
      } catch {
        if (!cancelled) setBox({ kind: "offline" });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [api, signedIn, eventId, occurrenceId, named.orgId, attempt]);

  const menu = box.kind === "ready" ? box.menu : null;
  const orgId = box.kind === "ready" ? box.orgId : null;
  const items = Object.entries(quantities)
    .filter(([, n]) => n > 0)
    .map(([ticketTypeId, quantity]) => ({ ticketTypeId, quantity }));
  const itemsText = JSON.stringify(items);

  // What the sale would cost, as the server will charge it (tax and fees included).
  useEffect(() => {
    if (!orgId || !menu || items.length === 0) return;
    let cancelled = false;
    void api
      .POST("/v1/orgs/{orgId}/events/{eventId}/box-office/quote", {
        params: { path: { orgId, eventId: menu.eventId } },
        body: { occurrenceId: menu.occurrenceId, items },
      })
      .then(({ data }) => !cancelled && setQuoted({ forItems: itemsText, quote: data ?? "error" }))
      .catch(() => !cancelled && setQuoted({ forItems: itemsText, quote: "error" }));
    return () => {
      cancelled = true;
    };
    // `items` is derived from `itemsText`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, orgId, menu, itemsText]);

  const quote = items.length > 0 && quoted?.forItems === itemsText ? quoted.quote : null;
  const currency = menu?.currency ?? "ETB";
  const money = (minor: number) => price(minor, currency, language);
  const total = quote && quote !== "error" ? quote.totalMinor : 0;
  const handed = cash.trim() ? minorOrZero(cash) : total;
  const short = total > 0 && handed < total;
  const drawerOpen = menu?.drawer?.status === "OPEN";
  const needsDrawer = total > 0 && !drawerOpen;
  // A phone number is optional; one that is typed must be a real number (shown under the field, no sale until fixed).
  const typedPhone = phone.trim() ? parsePhone(phone) : null;
  const buyerPhone = typedPhone?.ok ? typedPhone.e164 : undefined;
  const phoneError = typedPhone && !typedPhone.ok ? t("phone.invalid") : null;
  const ready =
    items.length > 0 &&
    quote !== null &&
    quote !== "error" &&
    !short &&
    !needsDrawer &&
    !phoneError;

  const setQuantity = useCallback((id: string, quantity: number) => {
    setQuantities((q) => ({ ...q, [id]: Math.max(0, quantity) }));
    setFailure(null);
  }, []);

  async function openDrawer() {
    if (!orgId || !menu) return;
    setOpening(true);
    setOpenError(null);
    const { data, response } = await api
      .POST("/v1/orgs/{orgId}/events/{eventId}/box-office/drawer/open", {
        params: { path: { orgId, eventId: menu.eventId } },
        body: { occurrenceId: menu.occurrenceId, openingFloatMinor: minorOrZero(float) },
      })
      .catch(() => ({ data: undefined, response: undefined }));
    setOpening(false);
    if (data) setBox({ kind: "ready", orgId, menu: { ...menu, drawer: data } });
    else if (response?.status === 409) setAttempt((n) => n + 1);
    else setOpenError(t(response ? "door.sell.error.generic" : "door.sell.error.offline"));
  }

  async function take() {
    if (!orgId || !menu || !ready) return;
    setBusy(true);
    setFailure(null);
    const body = {
      occurrenceId: menu.occurrenceId,
      items,
      ...(total > 0 && cash.trim() ? { cashTenderedMinor: handed } : {}),
      ...(name.trim() ? { buyerName: name.trim() } : {}),
      ...(buyerPhone ? { buyerPhone } : {}),
      language: language === "am" ? ("am" as const) : ("en" as const),
    };
    // The same sale keeps its key, so a retry after a lost answer returns the sale instead of making another.
    const signature = JSON.stringify(body);
    if (key.current?.signature !== signature) key.current = { signature, id: randomId() };
    try {
      const { data, response, error } = await api.POST(
        "/v1/orgs/{orgId}/events/{eventId}/box-office/sales",
        {
          params: {
            path: { orgId, eventId: menu.eventId },
            header: { "Idempotency-Key": key.current.id },
          },
          body,
        },
      );
      if (data) {
        setSold(data);
        key.current = null;
      } else {
        const code = (error as { code?: string } | undefined)?.code;
        setFailure(
          code === "SOLD_OUT"
            ? "soldOut"
            : response.status === 409
              ? "drawer"
              : response.status === 400
                ? "cash"
                : response.status === 422
                  ? "reused"
                  : "generic",
        );
        if (code === "SOLD_OUT") setAttempt((n) => n + 1); // what is left now
      }
    } catch {
      setFailure("offline");
    }
    setBusy(false);
  }

  function another() {
    setSold(null);
    setQuantities({});
    setCash("");
    setName("");
    setPhone("");
    setQuoted(null);
    setAttempt((n) => n + 1);
  }

  const title = <Stack.Screen options={{ title: t("door.sell.title") }} />;

  if (!eventId || (door.phase !== "paired" && !named.eventId))
    return (
      <Screen edges={[]}>
        {title}
        <EmptyState title={t("door.sell.unpaired")} />
      </Screen>
    );
  if (signedIn === false)
    return (
      <Screen edges={[]}>
        {title}
        <View style={{ gap: space[4] }}>
          <Banner tone="info">{t("door.sell.signIn")}</Banner>
          <SignInPanel />
        </View>
      </Screen>
    );
  if (sold)
    return (
      <Screen edges={[]}>
        {title}
        <SoldView sold={sold} phone={buyerPhone ?? ""} onAnother={another} />
      </Screen>
    );
  if (box.kind === "loading" || !menu)
    return (
      <Screen edges={[]}>
        {title}
        {box.kind === "loading" ? (
          <SkeletonRows count={4} />
        ) : (
          <EmptyState
            title={t(
              box.kind === "noAccess"
                ? "door.sell.noAccess"
                : box.kind === "notOnSale"
                  ? "door.sell.notOnSale"
                  : box.kind === "offline"
                    ? "door.sell.error.offline"
                    : "door.sell.error.generic",
            )}
            action={
              box.kind === "noAccess"
                ? undefined
                : { label: t("door.sync.retry"), onPress: () => setAttempt((n) => n + 1) }
            }
          />
        )}
      </Screen>
    );

  return (
    <Screen edges={[]} scroll={false}>
      {title}
      <ScreenScroll top>
        <SaleContext menu={menu} />
        {menu.tickets.length === 0 ? (
          <EmptyState icon="ticket" title={t("door.sell.noTickets")} />
        ) : (
          <>
            <TicketPicker menu={menu} quantities={quantities} onChange={setQuantity} />
            {needsDrawer ? (
              <DrawerClosed
                float={float}
                onFloat={setFloat}
                busy={opening}
                error={openError}
                onOpen={() => void openDrawer()}
              />
            ) : null}
            <Section title={t("door.sell.buyer")}>
              <TextField
                label={t("door.sell.name")}
                value={name}
                onChangeText={setName}
                autoComplete="name"
                maxLength={120}
              />
              <TextField
                label={t("door.sell.phone")}
                helper={t("door.sell.phoneHelp")}
                error={phoneError}
                prefix="+251"
                value={phone}
                onChangeText={setPhone}
                keyboardType="phone-pad"
                autoComplete="tel"
                maxLength={30}
              />
            </Section>
            {total > 0 ? (
              <View style={{ gap: space[3] }}>
                <TextField
                  label={t("door.sell.cashReceived")}
                  helper={t("door.sell.cashHelp")}
                  value={cash}
                  onChangeText={setCash}
                  keyboardType="decimal-pad"
                  error={short ? t("door.sell.error.cash") : null}
                />
                <Text role="bodyMedium" tone="muted" numeric>
                  {[
                    t("door.sell.change", { amount: money(Math.max(handed - total, 0)) }),
                    drawerOpen ? t("door.sell.drawerOpen") : t("door.sell.drawerClosed"),
                  ].join(" · ")}
                </Text>
              </View>
            ) : null}
            {failure ? <Banner tone="danger">{t(FAILURE_KEYS[failure]!)}</Banner> : null}
            {quote === "error" ? (
              <Banner tone="warning">{t("door.sell.error.quote")}</Banner>
            ) : null}
            <ConnectionLine />
          </>
        )}
      </ScreenScroll>
      {menu.tickets.length > 0 ? (
        <ActionBar
          primary={{
            loading: busy,
            disabled: !ready,
            label:
              items.length === 0
                ? t("door.sell.choose")
                : total > 0
                  ? t("door.sell.take", { amount: money(total) })
                  : t("door.sell.issue"),
            onPress: () => void take(),
          }}
        />
      ) : null}
    </Screen>
  );
}
