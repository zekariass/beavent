import { Banner, Button, Chip, EmptyState, Screen, Skeleton, Text, useApp } from "@beavent/native";
import { space } from "@beavent/ui";
import { pick } from "@beavent/venue";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";

import { LocationSheet } from "@/components/marketplace/location-sheet";
import { Rail } from "@/components/marketplace/rail";
import { DatePickerSheet } from "@/components/vendors/date-picker";
import { GuestsSheet } from "@/components/vendors/guests-sheet";
import { VendorCard } from "@/components/vendors/vendor-card";
import { fetchCity, rememberedArea, type AdminArea } from "@/lib/places";
import { fetchVendorCategories, isOffline, searchVendors, type VendorFilters } from "@/vendors/api";
import { chipDay, type VendorCard as Vendor } from "@/vendors/model";

/** `for` names the filters (and attempt) the answer is for; an answer for others counts as still loading. */
type List =
  | { status: "loading" }
  | { status: "error"; for: string; offline: boolean }
  | {
      status: "ready";
      for: string;
      items: Vendor[];
      next?: string;
      more: "idle" | "loading" | "error";
    };

/**
 * The vendors of one kind (V-02): chips for the date, the number of guests and the area narrow the list, which is the
 * best rated first. The date, guests and area travel on to the vendor page and the request, so they are asked once.
 */
export default function VendorListScreen() {
  const params = useLocalSearchParams<{ category: string; date?: string; guests?: string }>();
  const { api, t, language } = useApp();
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [date, setDate] = useState<string | undefined>(params.date || undefined);
  const [guests, setGuests] = useState<number | undefined>(
    params.guests ? Number(params.guests) : undefined,
  );
  // The area is chosen by code in the shared sheet; the API wants the area's id. `undefined` is the whole city.
  const [areaCode, setAreaCode] = useState<string | undefined>();
  const [city, setCity] = useState<{ city: AdminArea; areas: AdminArea[] }>();
  const [sheet, setSheet] = useState<"date" | "guests" | "area" | null>(null);
  const [answer, setList] = useState<List>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  const areaOf = (code: string | undefined) => city?.areas.find((a) => a.code === code);
  const area = areaOf(areaCode);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([rememberedArea(), fetchCity(api).catch(() => undefined)]).then(([code, found]) => {
      if (cancelled) return;
      setCity(found);
      if (code && found?.areas.some((a) => a.code === code)) setAreaCode(code);
      setReady(true);
    });
    fetchVendorCategories(api)
      .then((all) => {
        const c = all.find((x) => x.code === params.category);
        if (!cancelled && c) setTitle(pick(c.name, language));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [api, language, params.category]);

  const filters: VendorFilters = { date, guests, area: area?.id };
  const key = JSON.stringify(filters);
  const asked = `${key}|${attempt}`;
  const list: List =
    answer.status !== "loading" && answer.for !== asked ? { status: "loading" } : answer;
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    searchVendors(api, params.category, JSON.parse(key) as VendorFilters)
      .then(
        (page) =>
          !cancelled &&
          setList({
            status: "ready",
            for: asked,
            items: page.items,
            next: page.next,
            more: "idle",
          }),
      )
      .catch(
        (error: unknown) =>
          !cancelled && setList({ status: "error", for: asked, offline: isOffline(error) }),
      );
    return () => {
      cancelled = true;
    };
  }, [api, params.category, key, asked, ready]);

  const more = useCallback(async () => {
    if (list.status !== "ready" || !list.next) return;
    setList({ ...list, more: "loading" });
    try {
      const page = await searchVendors(api, params.category, filters, list.next);
      setList({
        status: "ready",
        for: list.for,
        items: [...list.items, ...page.items],
        next: page.next,
        more: "idle",
      });
    } catch {
      setList({ ...list, more: "error" });
    }
    // `filters` is derived from the state in `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, list, params.category, key]);

  const areaName = area ? pick(area.nameI18n ?? {}, language) || area.name : undefined;
  const dateLabel = date ? chipDay(date, language) : undefined;
  const clear = () => {
    setDate(undefined);
    setGuests(undefined);
    setAreaCode(undefined);
  };
  const filtered = date !== undefined || guests !== undefined || areaCode !== undefined;
  const open = (vendor: Vendor) =>
    router.push({
      pathname: "/vendor/[id]",
      params: {
        id: vendor.id,
        category: params.category,
        ...(date ? { date } : {}),
        ...(guests ? { guests: String(guests) } : {}),
        ...(area ? { area: area.id } : {}),
      },
    });

  return (
    <Screen edges={[]}>
      <Stack.Screen options={{ title }} />
      <Rail gap={space[2]}>
        <Chip
          label={dateLabel ?? t("eventServices.filter.date")}
          selected={date !== undefined}
          icon="calendar"
          onPress={() => setSheet("date")}
        />
        <Chip
          label={
            guests !== undefined
              ? t("eventServices.filter.guestsValue", { count: guests })
              : t("eventServices.filter.guests")
          }
          selected={guests !== undefined}
          icon="users"
          onPress={() => setSheet("guests")}
        />
        <Chip
          label={areaName ?? t("eventServices.filter.area")}
          selected={areaCode !== undefined}
          icon="pin"
          onPress={() => city && setSheet("area")}
        />
      </Rail>

      {list.status === "loading" ? (
        <View style={{ gap: space[6] }}>
          {[0, 1].map((i) => (
            <View key={i} style={{ gap: space[2] }}>
              <Skeleton width="100%" height={220} />
              <Skeleton height={20} width="60%" />
              <Skeleton height={16} width="40%" />
            </View>
          ))}
        </View>
      ) : list.status === "error" ? (
        <EmptyState
          icon={list.offline ? "wifiOff" : undefined}
          title={t("eventServices.list.error")}
          body={list.offline ? t("error.offline") : undefined}
          action={{ label: t("action.retry"), onPress: () => setAttempt((n) => n + 1) }}
        />
      ) : list.items.length === 0 ? (
        <EmptyState
          title={t("eventServices.list.empty.title")}
          body={t("eventServices.list.empty.body")}
          action={
            filtered ? { label: t("eventServices.list.empty.clear"), onPress: clear } : undefined
          }
        />
      ) : (
        <>
          <Text role="label" tone="muted" accessibilityLiveRegion="polite">
            {date && !list.next
              ? t("eventServices.list.countFree", {
                  count: list.items.length,
                  date: dateLabel ?? date,
                })
              : list.next
                ? t("eventServices.vendorsMore", { count: list.items.length })
                : t("eventServices.list.count", { count: list.items.length })}
          </Text>
          <View style={{ gap: space[6] }}>
            {list.items.map((vendor) => (
              <VendorCard key={vendor.id} vendor={vendor} onPress={() => open(vendor)} />
            ))}
          </View>
          {list.more === "error" ? <Banner tone="danger">{t("error.generic")}</Banner> : null}
          {list.next ? (
            <Button
              variant="secondary"
              label={t("eventServices.list.more")}
              loading={list.more === "loading"}
              onPress={more}
            />
          ) : null}
        </>
      )}

      <DatePickerSheet
        key={`date-${sheet === "date"}`}
        visible={sheet === "date"}
        title={t("eventServices.sheet.date")}
        value={date}
        onPick={(day) => {
          setDate(day);
          setSheet(null);
        }}
        onClear={() => {
          setDate(undefined);
          setSheet(null);
        }}
        onClose={() => setSheet(null)}
      />
      <GuestsSheet
        key={`guests-${sheet === "guests"}`}
        visible={sheet === "guests"}
        value={guests}
        onApply={(n) => {
          setGuests(n);
          setSheet(null);
        }}
        onClear={() => {
          setGuests(undefined);
          setSheet(null);
        }}
        onClose={() => setSheet(null)}
      />
      {city ? (
        <LocationSheet
          visible={sheet === "area"}
          city={city.city}
          areas={city.areas}
          selected={areaCode}
          onSelect={setAreaCode}
          onClose={() => setSheet(null)}
        />
      ) : null}
    </Screen>
  );
}
