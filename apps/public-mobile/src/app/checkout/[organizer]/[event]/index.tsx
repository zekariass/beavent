import type { Schemas } from "@beavent/api-client";
import { formatDualTime } from "@beavent/calendar";
import { localized } from "@beavent/i18n";
import {
  Banner,
  Button,
  Chip,
  Divider,
  DualLine,
  EmptyState,
  IconButton,
  Screen,
  SignInPanel,
  SkeletonRows,
  Text,
  TextField,
  useApp,
} from "@beavent/native";
import { radius, space } from "@beavent/ui";
import { eventRefundLine, price } from "@beavent/venue";
import { Stack, useLocalSearchParams, useRouter, type Href } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { Image } from "expo-image";
import { Linking, View } from "react-native";

import { QuantityStepper } from "@/components/tickets/quantity-stepper";
import { useCountdown } from "@/hooks/use-countdown";
import { StickyBar } from "@/components/tickets/sticky-bar";
import { useTicketOptions } from "@/hooks/use-ticket-options";
import {
  amountToMinor,
  answerKey,
  answersOf,
  clampOfferSelection,
  clampSelection,
  decodeSelection,
  emptyForms,
  extrasOf,
  formsComplete,
  holderKey,
  holderSlots,
  holdersOf,
  isOfferExpired,
  isSoldOut,
  itemsOf,
  needsDetails,
  questionSlots,
  refusalKey,
  selectedCount,
  type AskedQuestion,
  type EventQuote,
  type ExtraOffer,
  type Forms,
  type HeldOffer,
  type Selection,
  type TicketOption,
} from "@/tickets/model.ts";
import { eventWhen } from "@/wallet/format.ts";

type PublicEvent = Schemas["PublicEvent"];

const QUOTE_DELAY_MS = 300;

/**
 * Buying tickets (frames B4 to B6, full-screen over the event page, DD4): the names, answers, add-ons and amounts the
 * organizer asks for (only when there is something to ask), then the review with the all-in price, a promo code, sign-in
 * inline (DD10) and one primary action that places the order and opens the payment. The order screen takes over from there.
 * The event page links here with `checkoutHref(...)` (`src/tickets/model.ts`).
 */
export default function CheckoutScreen() {
  const params = useLocalSearchParams<{
    organizer: string;
    event: string;
    items?: string;
    occurrence?: string;
    access?: string;
    /** A place on the waitlist whose offer holds the tickets (from its screen's "Buy tickets"). */
    entry?: string;
  }>();
  const { api, t, signedIn } = useApp();
  const router = useRouter();
  const organizer = params.organizer!;
  const eventSlug = params.event!;
  const tickets = useTicketOptions(organizer, eventSlug, params.occurrence, params.access ?? "");
  const [event, setEvent] = useState<PublicEvent | null | "error">(null);
  const [asked, setAsked] = useState<{
    questions: AskedQuestion[];
    extras: ExtraOffer[];
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const initial = useMemo(() => decodeSelection(params.items), [params.items]);
  // Buying from a waitlist offer: what it holds, and until when. `null` while asked; "gone" once it is no longer open.
  const entryId = params.entry;
  const [held, setHeld] = useState<HeldOffer | "gone" | "error" | null>(null);
  useEffect(() => {
    if (!entryId || signedIn !== true) return;
    let cancelled = false;
    api
      .GET("/v1/me/event-waitlist/{entryId}", { params: { path: { entryId } } })
      .then(({ data }) => {
        if (cancelled) return;
        const offer = data?.offer;
        setHeld(
          data && data.status === "OFFERED" && offer?.status === "OPEN"
            ? {
                id: offer.id,
                ticketTypeId: data.ticketTypeId,
                quantity: offer.quantity,
                expiresAt: offer.expiresAt,
              }
            : data
              ? "gone"
              : "error",
        );
      })
      .catch(() => !cancelled && setHeld("error"));
    return () => {
      cancelled = true;
    };
  }, [api, entryId, signedIn, attempt]);

  useEffect(() => {
    let cancelled = false;
    api
      .GET("/v1/public/events/{organizerSlug}/{eventSlug}", {
        params: { path: { organizerSlug: organizer, eventSlug } },
      })
      .then(({ data }) => !cancelled && setEvent(data ?? "error"))
      .catch(() => !cancelled && setEvent("error"));
    return () => {
      cancelled = true;
    };
  }, [api, organizer, eventSlug, attempt]);

  const occurrenceId = tickets.options?.occurrenceId;
  useEffect(() => {
    if (!occurrenceId) return;
    let cancelled = false;
    void Promise.all([
      api
        .GET("/v1/public/events/{organizerSlug}/{eventSlug}/questions", {
          params: { path: { organizerSlug: organizer, eventSlug } },
        })
        .then(({ data }) => data?.items ?? [])
        .catch(() => []),
      api
        .GET("/v1/public/events/{organizerSlug}/{eventSlug}/extras", {
          params: { path: { organizerSlug: organizer, eventSlug }, query: { occurrenceId } },
        })
        .then(({ data }) => data?.items ?? [])
        .catch(() => []),
    ]).then(([questions, extras]) => !cancelled && setAsked({ questions, extras }));
    return () => {
      cancelled = true;
    };
  }, [api, organizer, eventSlug, occurrenceId, attempt]);

  // A full-screen flow has no back arrow of its own (it is the first screen of its stack), so it carries a close button.
  const header = (
    <Stack.Screen
      options={{
        title: t("tickets.review.title"),
        headerRight: () => (
          <IconButton
            icon="close"
            label={t("booking.close")}
            variant="plain"
            onPress={() => router.back()}
          />
        ),
      }}
    />
  );
  const retry = () => {
    setEvent(null);
    setHeld(null);
    setAttempt((n) => n + 1);
    tickets.refresh();
  };

  // A waitlist offer is the person's own: it needs the sign-in first, then whether it still holds the tickets.
  if (entryId && signedIn === false)
    return (
      <Screen edges={[]}>
        {header}
        <Text role="body">{t("event-waitlist.signedOut")}</Text>
        <SignInPanel askName />
      </Screen>
    );
  if (entryId && held === "gone")
    return (
      <Screen edges={[]}>
        {header}
        <EmptyState
          title={t("event-waitlist.checkout.expired")}
          action={{ label: t("event-waitlist.seeEvent"), onPress: () => router.back() }}
        />
      </Screen>
    );

  if (
    event === "error" ||
    tickets.status === "error" ||
    tickets.status === "offline" ||
    (entryId && held === "error")
  )
    return (
      <Screen edges={[]}>
        {header}
        <EmptyState
          title={t("events.order.loadError.title")}
          body={t(
            tickets.status === "offline"
              ? "events.checkout.offline"
              : "events.order.loadError.body",
          )}
          action={{ label: t("action.retry"), onPress: retry }}
        />
      </Screen>
    );
  if (!event || !tickets.options || !asked || (entryId && !held))
    return (
      <Screen edges={[]}>
        {header}
        <SkeletonRows count={5} />
      </Screen>
    );
  return (
    <Flow
      key={`${attempt}-${tickets.options.occurrenceId}`}
      organizer={organizer}
      eventSlug={eventSlug}
      event={event}
      options={tickets.options}
      accessCode={tickets.accessCode}
      questions={asked.questions}
      extras={asked.extras}
      initial={initial}
      offer={held && typeof held === "object" ? held : null}
      onChooseAgain={() => {
        tickets.refresh();
        if (router.canGoBack()) router.back();
      }}
    />
  );
}

function Flow({
  organizer,
  eventSlug,
  event,
  options,
  accessCode,
  questions,
  extras,
  initial,
  offer,
  onChooseAgain,
}: {
  organizer: string;
  eventSlug: string;
  event: PublicEvent;
  options: Schemas["TicketOptions"];
  accessCode: string;
  questions: AskedQuestion[];
  extras: ExtraOffer[];
  initial: Selection;
  /** The waitlist offer the order buys from (its type, up to what it holds), or `null`. */
  offer: HeldOffer | null;
  onChooseAgain: () => void;
}) {
  const { api, t, language, display, signedIn } = useApp();
  const router = useRouter();
  const types = options.items;
  const selection = useMemo(
    () => (offer ? clampOfferSelection(initial, types, offer) : clampSelection(initial, types)),
    [initial, types, offer],
  );
  // The offer's tickets are held until a time; past it (or once the server says so) they went to the next person.
  const offerSeconds = useCountdown(offer?.expiresAt);
  const [offerRefused, setOfferRefused] = useState(false);
  const offerGone = offer !== null && (offerRefused || offerSeconds === 0);
  const count = selectedCount(selection);
  const slots = useMemo(() => holderSlots(selection, types), [selection, types]);
  const sellingExtras = extras.filter((x) => x.state === "ON_SALE");
  const detailsNeeded = needsDetails(selection, types, questions, sellingExtras);
  const [step, setStep] = useState<"details" | "review">(detailsNeeded ? "details" : "review");
  const [forms, setForms] = useState<Forms>(emptyForms);
  const asksAmount = (o: TicketOption) =>
    o.pricing === "DONATION" || o.pricing === "PAY_WHAT_YOU_WANT";
  const [amountText, setAmountText] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      types.filter(asksAmount).map((o) => [o.id, String(Math.round(o.priceMinor / 100))]),
    ),
  );
  const [promo, setPromo] = useState("");
  const [promoOpen, setPromoOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);

  const title =
    event.translations[language]?.title ??
    event.translations[event.sourceLanguage]?.title ??
    Object.values(event.translations)[0]?.title ??
    "";
  const timezone = event.schedule?.timezone ?? event.pattern?.timezone ?? "Africa/Addis_Ababa";
  const when = eventWhen({ startsAt: options.startsAt, timezone }, display);

  const amounts = useMemo(() => {
    const out: Record<string, number> = {};
    for (const o of types) {
      if (!asksAmount(o) || (selection[o.id] ?? 0) === 0) continue;
      const minor = amountToMinor(amountText[o.id] ?? "", o.currency);
      if (minor !== null) out[o.id] = minor;
    }
    return out;
  }, [types, selection, amountText]);
  const amountProblem = types.find(
    (o) =>
      asksAmount(o) &&
      (selection[o.id] ?? 0) > 0 &&
      (amounts[o.id] === undefined || amounts[o.id]! < (o.minPriceMinor ?? 0)),
  );
  const items = useMemo(() => itemsOf(selection, types, amounts), [selection, types, amounts]);
  const extraItems = useMemo(() => extrasOf(forms), [forms]);
  const complete = formsComplete(questions, slots, forms) && !amountProblem;

  // --- the price: the all-in total from the price endpoint, again whenever what is bought changes ----------------------------
  const [quote, setQuote] = useState<
    { key: string; value: EventQuote } | { key: string; error: string } | null
  >(null);
  const quoteKey = JSON.stringify([items, extraItems, promo.trim(), accessCode]);
  useEffect(() => {
    if (step !== "review" || items.length === 0 || amountProblem) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      api
        .POST("/v1/public/events/{organizerSlug}/{eventSlug}/quote", {
          params: { path: { organizerSlug: organizer, eventSlug } },
          body: {
            occurrenceId: options.occurrenceId,
            items,
            ...(extraItems.length > 0 ? { extras: extraItems } : {}),
            ...(promo.trim() ? { promoCode: promo.trim() } : {}),
            ...(accessCode ? { accessCode } : {}),
            ...(offer ? { waitlistOfferId: offer.id } : {}),
          },
        })
        .then(({ data, error }) => {
          if (cancelled) return;
          if (data) setQuote({ key: quoteKey, value: data });
          else {
            if (isOfferExpired(error)) setOfferRefused(true);
            else if (isSoldOut(error)) setConflict(true);
            setQuote({ key: quoteKey, error: t(refusalKey(error)) });
          }
        })
        .catch(
          () => !cancelled && setQuote({ key: quoteKey, error: t("events.checkout.quoteError") }),
        );
    }, QUOTE_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    api,
    organizer,
    eventSlug,
    options.occurrenceId,
    items,
    extraItems,
    promo,
    accessCode,
    step,
    quoteKey,
    amountProblem,
    offer,
    t,
  ]);
  const current = quote?.key === quoteKey ? quote : null;
  const priced = current && "value" in current ? current.value : null;

  async function place() {
    if (!priced) return;
    setBusy(true);
    setProblem(null);
    try {
      const holders = holdersOf(slots, forms);
      const answers = answersOf(questions, slots, forms);
      const { data, error, response } = await api.POST("/v1/me/event-orders", {
        body: {
          organizerSlug: organizer,
          eventSlug,
          occurrenceId: options.occurrenceId,
          items,
          ...(extraItems.length > 0 ? { extras: extraItems } : {}),
          ...(holders.length > 0 ? { holders } : {}),
          ...(answers.length > 0 ? { answers } : {}),
          ...(promo.trim() ? { promoCode: promo.trim() } : {}),
          ...(accessCode ? { accessCode } : {}),
          ...(offer ? { waitlistOfferId: offer.id } : {}),
        },
      });
      if (!data) {
        if (isOfferExpired(error)) setOfferRefused(true);
        else if (isSoldOut(error)) setConflict(true);
        else
          setProblem(
            t(response.status === 401 ? "events.checkout.error.generic" : refusalKey(error)),
          );
        return;
      }
      // A free order is confirmed already; a paid one goes to the provider's page, opened outside the app, and the order
      // screen waits for the payment (it also pays again if the page did not open).
      let paymentError = false;
      if (data.status === "PENDING_PAYMENT" && (data.payment?.dueNowMinor ?? data.totalMinor) > 0) {
        const started = await api
          .POST("/v1/me/event-orders/{orderId}/payment", {
            params: { path: { orderId: data.id } },
            body: { language },
          })
          .catch(() => ({ data: undefined }));
        if (started.data?.redirectUrl)
          await Linking.openURL(started.data.redirectUrl).catch(() => {
            paymentError = true;
          });
        else paymentError = true;
      }
      router.replace(`/event-order/${data.id}${paymentError ? "?paymentError=1" : ""}` as Href);
    } catch {
      setProblem(t("events.checkout.offline"));
    } finally {
      setBusy(false);
    }
  }

  // A full-screen flow has no back arrow of its own (it is the first screen of its stack), so it carries a close button.
  const header = (
    <Stack.Screen
      options={{
        title: t("tickets.review.title"),
        headerRight: () => (
          <IconButton
            icon="close"
            label={t("booking.close")}
            variant="plain"
            onPress={() => router.back()}
          />
        ),
      }}
    />
  );

  if (conflict)
    return (
      <Screen edges={[]}>
        {header}
        <View style={{ gap: space[3], alignItems: "flex-start" }}>
          <Text role="title1" accessibilityRole="header">
            {t("tickets.conflict.title")}
          </Text>
          <Text role="body" tone="muted">
            {t("tickets.conflict.body")}
          </Text>
          <Button label={t("events.order.chooseAgain")} onPress={onChooseAgain} />
        </View>
      </Screen>
    );
  if (count === 0)
    return (
      <Screen edges={[]}>
        {header}
        <EmptyState
          title={t("events.checkout.pickTickets")}
          action={{
            label: t("events.order.chooseAgain"),
            variant: "primary",
            onPress: onChooseAgain,
          }}
        />
      </Screen>
    );

  const money = (minor: number) =>
    price(minor, options.items[0]?.currency ?? event.currency, language);
  const total = priced ? priced.totalMinor : null;
  const refund = eventRefundLine(
    event.settings,
    event.postponement,
    event.schedule?.timezone ?? event.pattern?.timezone ?? "Africa/Addis_Ababa",
    language,
    t,
  );

  // From a waitlist offer: what it holds and until when, or that it ran out (then nothing can be bought from it).
  const offerNote = offer ? (
    offerGone ? (
      <Banner tone="warning">{t("event-waitlist.checkout.expired")}</Banner>
    ) : (
      <Banner tone="info" icon="clock">
        {t("event-waitlist.checkout.fromOffer", {
          count: offer.quantity,
          time: formatDualTime(offer.expiresAt, { ...display, timeZone: timezone }).primary,
        })}
      </Banner>
    )
  ) : null;

  // --- step 1: what the organizer asks ---------------------------------------------------------------------------------------------
  if (step === "details")
    return (
      <View style={{ flex: 1 }}>
        <Screen edges={[]}>
          {header}
          <EventHeading
            title={title}
            when={when}
            cover={event.coverVariants.w320 ?? event.coverUrl}
          />
          {offerNote}
          {types.some((o) => asksAmount(o) && (selection[o.id] ?? 0) > 0) ? (
            <View style={{ gap: space[3] }}>
              {types
                .filter((o) => asksAmount(o) && (selection[o.id] ?? 0) > 0)
                .map((o) => {
                  const minor = amountToMinor(amountText[o.id] ?? "", o.currency);
                  const low = minor === null || minor < (o.minPriceMinor ?? 0);
                  return (
                    <TextField
                      key={o.id}
                      label={`${t("events.checkout.amount")}: ${localized(o.name, language, event.sourceLanguage)}`}
                      helper={t("events.checkout.amountHint", { min: money(o.minPriceMinor ?? 0) })}
                      value={amountText[o.id] ?? ""}
                      onChangeText={(text) => setAmountText((a) => ({ ...a, [o.id]: text }))}
                      keyboardType="decimal-pad"
                      error={
                        low
                          ? t("events.checkout.amountInvalid", { min: money(o.minPriceMinor ?? 0) })
                          : null
                      }
                    />
                  );
                })}
            </View>
          ) : null}

          {slots.length > 0 ? (
            <View style={{ gap: space[4] }}>
              {slots.map((s, n) => {
                const type = types.find((o) => o.id === s.ticketTypeId)!;
                return (
                  <TextField
                    key={holderKey(s)}
                    label={t("events.checkout.forTicket", {
                      n: n + 1,
                      name: localized(type.name, language, event.sourceLanguage),
                    })}
                    helper={t("events.checkout.holderName")}
                    value={forms.names[holderKey(s)] ?? ""}
                    onChangeText={(text) =>
                      setForms((f) => ({ ...f, names: { ...f.names, [holderKey(s)]: text } }))
                    }
                    autoComplete="name"
                    maxLength={120}
                  />
                );
              })}
            </View>
          ) : null}

          {questions.length > 0 ? (
            <View style={{ gap: space[4] }}>
              <Text role="title1" accessibilityRole="header">
                {t("events.checkout.questions")}
              </Text>
              {questions.map((q) =>
                questionSlots(q, slots).map((slot) => {
                  const key = answerKey(q.id, slot);
                  const asked = localized(q.label, language, event.sourceLanguage);
                  // One answer per ticket: say which ticket this one is for when there is more than one.
                  const own = slot ? slots.indexOf(slot) : -1;
                  const label =
                    own >= 0 && slots.length > 1
                      ? `${asked} · ${t("events.checkout.forTicket", {
                          n: own + 1,
                          name: localized(
                            types.find((o) => o.id === slot!.ticketTypeId)!.name,
                            language,
                            event.sourceLanguage,
                          ),
                        })}`
                      : asked;
                  const value = forms.answers[key] ?? "";
                  const set = (text: string) =>
                    setForms((f) => ({ ...f, answers: { ...f.answers, [key]: text } }));
                  return q.kind === "CHOICE" ? (
                    <View key={key} style={{ gap: space[2] }}>
                      <Text role="label">
                        {label}
                        {q.required ? ` (${t("events.checkout.required")})` : ""}
                      </Text>
                      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[2] }}>
                        {q.choices.map((c) => (
                          <Chip
                            key={c.key}
                            label={localized(c.label, language, event.sourceLanguage)}
                            selected={value === c.key}
                            onPress={() => set(value === c.key ? "" : c.key)}
                          />
                        ))}
                      </View>
                    </View>
                  ) : (
                    <TextField
                      key={key}
                      label={`${label}${q.required ? ` (${t("events.checkout.required")})` : ""}`}
                      value={value}
                      onChangeText={set}
                      maxLength={500}
                    />
                  );
                }),
              )}
            </View>
          ) : null}

          {sellingExtras.length > 0 ? (
            <View style={{ gap: space[2] }}>
              <Text role="title1" accessibilityRole="header">
                {t("events.checkout.extras.title")}
              </Text>
              <Text role="caption" tone="muted">
                {t("events.checkout.extras.hint")}
              </Text>
              {sellingExtras.map((x, k) => {
                const name = localized(x.name, language, event.sourceLanguage);
                const n = forms.extras[x.id] ?? 0;
                const cap = Math.min(x.maxPerOrder, x.left ?? Number.POSITIVE_INFINITY);
                return (
                  <View key={x.id}>
                    {k > 0 && <Divider inset={0} />}
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: space[3],
                        paddingVertical: space[3],
                      }}
                    >
                      <View style={{ flex: 1, gap: space[1] }}>
                        <Text role="bodyStrong">{name}</Text>
                        <Text role="body" tone="muted" numeric>
                          {price(x.priceMinor, x.currency, language)}
                        </Text>
                        {localized(x.pickupNote, language, event.sourceLanguage) ? (
                          <Text role="caption" tone="muted">
                            {t("events.checkout.extras.pickup", {
                              where: localized(x.pickupNote, language, event.sourceLanguage),
                            })}
                          </Text>
                        ) : null}
                      </View>
                      <QuantityStepper
                        name={name}
                        value={n}
                        canMore={n < cap}
                        onFewer={() =>
                          setForms((f) => ({
                            ...f,
                            extras: { ...f.extras, [x.id]: Math.max(0, n - 1) },
                          }))
                        }
                        onMore={() =>
                          setForms((f) => ({ ...f, extras: { ...f.extras, [x.id]: n + 1 } }))
                        }
                      />
                    </View>
                  </View>
                );
              })}
            </View>
          ) : null}
        </Screen>
        <StickyBar
          note={
            complete ? null : (
              <Text role="caption" tone="muted">
                {t("events.checkout.needAnswer")}
              </Text>
            )
          }
        >
          <Text role="bodyStrong" style={{ flexShrink: 0 }}>
            {t("events.checkout.count", { count })}
          </Text>
          <View style={{ flex: 1, flexDirection: "row", justifyContent: "flex-end" }}>
            <Button
              label={t("events.checkout.continue")}
              disabled={!complete}
              onPress={() => setStep("review")}
            />
          </View>
        </StickyBar>
      </View>
    );

  // --- step 2: the review and the order --------------------------------------------------------------------------------------------
  const needsSignIn = signedIn === false;
  const free = priced !== null && priced.totalMinor === 0;
  return (
    <View style={{ flex: 1 }}>
      <Screen edges={[]}>
        {header}
        <EventHeading
          title={title}
          when={when}
          cover={event.coverVariants.w320 ?? event.coverUrl}
        />
        {offerNote}
        {detailsNeeded ? (
          <View style={{ alignItems: "flex-start", marginTop: -space[4] }}>
            <Button
              flush
              variant="tertiary"
              label={t("tickets.review.change")}
              onPress={() => setStep("details")}
            />
          </View>
        ) : null}

        {current && "error" in current ? (
          <View style={{ gap: space[3] }}>
            <Banner tone="danger">{current.error}</Banner>
            <Button
              variant="secondary"
              label={t("events.order.chooseAgain")}
              onPress={onChooseAgain}
            />
          </View>
        ) : priced ? (
          <View>
            {priced.lines.map((l, k) => (
              <View key={`${l.type}-${l.ticketTypeId ?? l.extraId ?? k}`}>
                {k > 0 && <Divider inset={0} />}
                <View
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    gap: space[4],
                    paddingVertical: space[3],
                  }}
                >
                  <Text
                    role="body"
                    tone={l.type === "TICKET" ? "default" : "muted"}
                    style={{ flex: 1 }}
                  >
                    {l.type === "BUYER_FEE"
                      ? t("events.checkout.fee")
                      : `${l.quantity} × ${l.description}`}
                  </Text>
                  <Text role="body" tone={l.type === "TICKET" ? "default" : "muted"} numeric>
                    {l.totalMinor === 0 ? t("event.ticket.free") : money(l.totalMinor)}
                  </Text>
                </View>
              </View>
            ))}
            {priced.discountMinor > 0 ? (
              <>
                <Divider inset={0} />
                <View
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    paddingVertical: space[3],
                  }}
                >
                  <Text role="body" tone="muted">
                    {priced.promoCode
                      ? t("events.checkout.discountCode", { code: priced.promoCode })
                      : t("events.checkout.discount")}
                  </Text>
                  <Text role="body" tone="muted" numeric>
                    {"−"}
                    {money(priced.discountMinor)}
                  </Text>
                </View>
              </>
            ) : null}
            <Divider inset={0} />
            <View
              style={{
                flexDirection: "row",
                justifyContent: "space-between",
                paddingVertical: space[3],
              }}
            >
              <Text role="bodyStrong">{t("events.checkout.total")}</Text>
              <Text role="bodyStrong" numeric>
                {free ? t("event.ticket.free") : money(priced.totalMinor)}
              </Text>
            </View>
            {!free ? (
              <Text role="caption" tone="muted">
                {t("events.checkout.allIn")}
                {priced.taxMinor > 0
                  ? ` ${t("events.checkout.tax", { tax: money(priced.taxMinor) })}`
                  : ""}
              </Text>
            ) : null}
          </View>
        ) : (
          <View style={{ gap: space[2] }}>
            <SkeletonRows count={3} />
            <Text role="caption" tone="muted" accessibilityLiveRegion="polite">
              {t("events.checkout.pricing")}
            </Text>
          </View>
        )}

        {promoOpen ? (
          <View style={{ gap: space[2] }}>
            <TextField
              label={t("events.checkout.promo.label")}
              value={promo}
              onChangeText={setPromo}
              autoCapitalize="characters"
              autoCorrect={false}
            />
            {priced?.promoStatus ? (
              <Text
                role="caption"
                tone={priced.promoStatus === "APPLIED" ? "success" : "danger"}
                accessibilityLiveRegion="polite"
              >
                {t(`events.checkout.promo.${priced.promoStatus}`)}
              </Text>
            ) : null}
          </View>
        ) : (
          <View style={{ alignItems: "flex-start" }}>
            <Button
              flush
              variant="tertiary"
              label={t("events.checkout.promo.open")}
              onPress={() => setPromoOpen(true)}
            />
          </View>
        )}

        <View style={{ gap: space[1] }}>
          <Text role="caption" tone="muted">
            {t("events.checkout.hold")}
          </Text>
          <Text role="caption" tone="muted">
            {t("events.checkout.terms", { refund })}
          </Text>
        </View>

        {problem ? <Banner tone="danger">{problem}</Banner> : null}
        {needsSignIn ? (
          <View style={{ gap: space[3] }}>
            <Text role="title1" accessibilityRole="header">
              {t("tickets.review.signIn")}
            </Text>
            <Text role="body" tone="muted">
              {t("booking.signIn.intro")}
            </Text>
            <SignInPanel askName />
          </View>
        ) : null}
      </Screen>

      {needsSignIn ? null : (
        <StickyBar>
          <View style={{ flexShrink: 0 }}>
            <Text role="bodyStrong" numeric>
              {total === null ? "" : free ? t("event.ticket.free") : money(total)}
            </Text>
            <Text role="caption" tone="muted">
              {t("events.checkout.count", { count })}
            </Text>
          </View>
          <View style={{ flex: 1, flexDirection: "row", justifyContent: "flex-end" }}>
            <Button
              label={
                free
                  ? t("events.checkout.payFree")
                  : t("events.checkout.pay", { amount: total === null ? "" : money(total) })
              }
              loading={busy}
              disabled={priced === null || signedIn === null || offerGone}
              onPress={() => void place()}
            />
          </View>
        </StickyBar>
      )}
    </View>
  );
}

/** The event being bought (Figma M-TK-01): a small photo, the name and when, both calendars and clocks. */
function EventHeading({
  title,
  when,
  cover,
}: {
  title: string;
  when: ReturnType<typeof eventWhen>;
  cover?: string | undefined;
}) {
  const { colors } = useApp();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: space[3] }}>
      {cover ? (
        <Image
          source={{ uri: cover }}
          accessible={false}
          contentFit="cover"
          style={{
            width: 56,
            height: 56,
            borderRadius: radius.md,
            backgroundColor: colors.surface,
          }}
        />
      ) : null}
      <View style={{ flex: 1, gap: space[0.5] }}>
        <Text role="title2" accessibilityRole="header" lines={2}>
          {title}
        </Text>
        <DualLine value={when.date} />
        <DualLine value={when.time} />
      </View>
    </View>
  );
}
