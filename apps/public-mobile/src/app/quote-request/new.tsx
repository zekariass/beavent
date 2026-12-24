import {
  Banner,
  Button,
  CheckRow,
  Chip,
  Divider,
  IconButton,
  Screen,
  Section,
  SelectField,
  StickyActionBar,
  Text,
  TextField,
  useApp,
  useToast,
} from "@beavent/native";
import { layout, space } from "@beavent/ui";
import { todayIn } from "@beavent/venue";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";

import { InlineSignIn } from "@/components/account/inline-sign-in";
import { DatePickerSheet } from "@/components/vendors/date-picker";
import { MARKET } from "@/lib/places";
import { fetchVendor, isOffline, searchVendors } from "@/vendors/api";
import {
  askErrors,
  dualDayLine,
  EVENT_TYPES,
  MAX_VENDORS_PER_REQUEST,
  requestBody,
  type AskForm,
  type VendorCard,
  type VendorDetail,
} from "@/vendors/model";

/**
 * Ask for a quote (V-04): what the event is, when, how many guests, where, an optional budget and notes, sent to this
 * vendor and, if the person likes, a few more of the same kind. Nothing is paid until a quote is accepted. The sign-in
 * is a sheet over the form (DD10), so what was typed stays; the request goes as soon as the person is in.
 */
export default function AskForQuoteScreen() {
  const params = useLocalSearchParams<{
    vendor: string;
    category?: string;
    date?: string;
    guests?: string;
    area?: string;
  }>();
  const { api, t, language, signedIn } = useApp();
  const router = useRouter();
  const toast = useToast();
  const today = todayIn(MARKET.timeZone);

  const [vendor, setVendor] = useState<VendorDetail | null>(null);
  const [others, setOthers] = useState<VendorCard[] | null>(null);
  const [extra, setExtra] = useState<readonly string[]>([]);
  const [form, setForm] = useState<AskForm>({
    eventType: "WEDDING",
    eventOn: params.date ?? "",
    guests: params.guests ?? "",
    place: "",
    budget: "",
    notes: "",
  });
  const [tried, setTried] = useState(false);
  const [picking, setPicking] = useState(false);
  const [signIn, setSignIn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const set = (patch: Partial<AskForm>) => setForm((f) => ({ ...f, ...patch }));

  useEffect(() => {
    let cancelled = false;
    fetchVendor(api, params.vendor)
      .then((found) => !cancelled && setVendor(found))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [api, params.vendor]);

  const category = params.category ?? vendor?.categories[0]?.code;
  const guestsNumber = Number(form.guests.replace(/[,\s]/g, ""));
  const guestsOk = Number.isInteger(guestsNumber) && guestsNumber >= 1;
  useEffect(() => {
    if (!category) return;
    let cancelled = false;
    searchVendors(api, category, {
      date: form.eventOn >= today ? form.eventOn : undefined,
      guests: guestsOk ? guestsNumber : undefined,
      area: params.area,
    })
      .then((page) => {
        if (cancelled) return;
        setOthers(page.items.filter((v) => v.id !== params.vendor).slice(0, 8));
      })
      .catch(() => !cancelled && setOthers([]));
    return () => {
      cancelled = true;
    };
  }, [api, category, form.eventOn, guestsNumber, guestsOk, params.area, params.vendor, today]);
  // A vendor that no longer fits the date or guests drops out of the chosen ones.
  const chosen = extra.filter((id) => others?.some((v) => v.id === id));
  const count = 1 + chosen.length;

  const errors = tried ? askErrors(form, today) : {};

  async function send() {
    setTried(true);
    setProblem(null);
    if (Object.keys(askErrors(form, today)).length > 0 || !category) return;
    if (!signedIn) {
      setSignIn(true);
      return;
    }
    setBusy(true);
    try {
      const { data, response } = await api.POST("/v1/me/quote-requests", {
        body: requestBody(form, category, [params.vendor, ...chosen], params.area),
      });
      if (data) {
        toast.show(t("eventServices.ask.sent", { count: data.vendors.length }));
        router.replace({ pathname: "/quote-request/[id]", params: { id: data.id } });
        return;
      }
      if (response.status === 401) setSignIn(true);
      else if (response.status === 409) setProblem(t("eventServices.ask.error.refused"));
      else if (response.status === 400 && count > MAX_VENDORS_PER_REQUEST)
        setProblem(t("eventServices.ask.error.tooMany", { max: MAX_VENDORS_PER_REQUEST }));
      else setProblem(t("error.generic"));
    } catch (error) {
      setProblem(isOffline(error) ? t("error.offline") : t("error.generic"));
    } finally {
      setBusy(false);
    }
  }

  // The person signed in from the sheet: send what they wrote.
  const sent = useRef(false);
  useEffect(() => {
    if (signIn && signedIn === true && !sent.current) {
      sent.current = true;
      setSignIn(false);
      void send();
    }
    // `send` reads the current form; the sign-in finishing is the trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signIn, signedIn]);

  if (signIn && signedIn !== true)
    return (
      <Screen edges={[]}>
        <Stack.Screen options={{ title: t("eventServices.ask.title") }} />
        <InlineSignIn
          title={t("eventServices.ask.signIn.title")}
          body={t("eventServices.ask.signIn.body")}
        />
        <Button
          flush
          variant="tertiary"
          label={t("booking.back")}
          onPress={() => setSignIn(false)}
        />
      </Screen>
    );

  const message = (key: keyof typeof errors) => (errors[key] ? t(errors[key]) : undefined);
  return (
    <View style={{ flex: 1 }}>
      <Screen edges={[]}>
        <Stack.Screen
          options={{
            title: t("eventServices.ask.title"),
            headerLeft: () => (
              <IconButton
                icon="close"
                label={t("booking.close")}
                onPress={() => router.back()}
                variant="plain"
              />
            ),
          }}
        />
        <Text role="body" tone="muted">
          {count > 1
            ? t("eventServices.ask.introMany", { count })
            : t("eventServices.ask.intro", { name: vendor?.name ?? "…" })}
        </Text>

        <Section title={t("eventServices.ask.event")}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[2] }}>
            {EVENT_TYPES.map((type) => (
              <Chip
                key={type}
                label={t(`eventType.${type}`)}
                selected={form.eventType === type}
                onPress={() => set({ eventType: type })}
              />
            ))}
          </View>
        </Section>

        <View style={{ gap: space[4] }}>
          <View style={{ gap: space[2] }}>
            <SelectField
              label={t("eventServices.ask.date")}
              value={form.eventOn ? dualDayLine(form.eventOn, language) : null}
              placeholder={t("eventServices.ask.datePlaceholder")}
              onPress={() => setPicking(true)}
            />
            {message("eventOn") ? (
              <Text role="caption" tone="danger" accessibilityLiveRegion="polite">
                {message("eventOn")}
              </Text>
            ) : null}
          </View>
          <TextField
            label={t("eventServices.ask.guests")}
            value={form.guests}
            onChangeText={(guests) => set({ guests })}
            keyboardType="number-pad"
            inputMode="numeric"
            maxLength={6}
            error={message("guests")}
          />
          <TextField
            label={t("eventServices.ask.where")}
            helper={t("eventServices.ask.whereHelper")}
            value={form.place}
            onChangeText={(place) => set({ place })}
            maxLength={200}
            error={message("place")}
          />
          <TextField
            label={t("eventServices.ask.budget")}
            helper={t("eventServices.ask.budgetHelper")}
            value={form.budget}
            onChangeText={(budget) => set({ budget })}
            keyboardType="number-pad"
            inputMode="numeric"
            maxLength={12}
            error={message("budget")}
          />
          <TextField
            label={t("eventServices.ask.notes")}
            value={form.notes}
            onChangeText={(notes) => set({ notes })}
            multiline
            maxLength={1000}
          />
        </View>

        {others && others.length > 0 ? (
          <Section title={t("eventServices.ask.more")}>
            <Text role="label" tone="muted">
              {t("eventServices.ask.moreBody", { max: MAX_VENDORS_PER_REQUEST })}
            </Text>
            <View style={{ marginHorizontal: -layout.gutter }}>
              {others.map((other, k) => {
                const on = chosen.includes(other.id);
                const full = !on && count >= MAX_VENDORS_PER_REQUEST;
                return (
                  <View key={other.id} style={{ opacity: full ? 0.5 : 1 }}>
                    {k > 0 && <Divider inset={layout.gutter} />}
                    <CheckRow
                      title={other.name}
                      subtitle={[
                        other.area,
                        other.rating ? `${other.rating.toFixed(1)}` : undefined,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                      checked={on}
                      onPress={() =>
                        full
                          ? undefined
                          : setExtra(
                              on ? chosen.filter((id) => id !== other.id) : [...chosen, other.id],
                            )
                      }
                    />
                  </View>
                );
              })}
            </View>
            <Text role="caption" tone="muted">
              {t("eventServices.ask.moreCount", { count, max: MAX_VENDORS_PER_REQUEST })}
            </Text>
          </Section>
        ) : null}
        {problem ? <Banner tone="danger">{problem}</Banner> : null}
        {others && others.length === 0 && (form.eventOn || guestsOk) ? (
          <Text role="caption" tone="muted">
            {t("eventServices.ask.moreNone")}
          </Text>
        ) : null}

        <DatePickerSheet
          key={`date-${picking}`}
          visible={picking}
          title={t("eventServices.sheet.date")}
          value={form.eventOn || undefined}
          min={today}
          onPick={(day) => {
            set({ eventOn: day });
            setPicking(false);
          }}
          onClose={() => setPicking(false)}
        />
      </Screen>
      <StickyActionBar label={t("eventServices.ask.send")} onPress={send} loading={busy} />
    </View>
  );
}
