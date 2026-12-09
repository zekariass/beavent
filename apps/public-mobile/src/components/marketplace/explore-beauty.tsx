import { Button, Chip, EmptyState, Section, Skeleton, useApp } from "@beavent/native";
import { layout, space } from "@beavent/ui";
import {
  lastVisitText,
  pick,
  todayIn,
  toRecord,
  type Filters,
  type PastVisit,
  type SearchItem,
  type SearchPage,
} from "@beavent/venue";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { ScrollView, View } from "react-native";

import { useMenuNames } from "../../hooks/use-menu-names";
import { useSaved } from "../../hooks/use-saved";
import {
  fetchBookAgain,
  fetchCategories,
  fetchCity,
  fetchPlaces,
  MARKET,
  type AdminArea,
  type Category,
} from "../../lib/places";
import { CARD_WIDTH, VenueCard } from "./venue-card";
import { VenueResultRow } from "./venue-result-row";

/** Below this many places the groups would only repeat each other: one list of everything instead (DD12). */
const MIN_PLACES_FOR_GROUPS = 8;
const MIN_PER_GROUP = 3;

type Data = {
  city: AdminArea;
  areas: AdminArea[];
  categories: Category[];
  all: SearchPage;
  today: SearchPage;
  atHome: SearchPage;
  newest: SearchPage;
};
// `key` is the area the answer is for; an answer for another area counts as still loading.
type Key = string | null | undefined;
type State =
  { status: "loading" } | { status: "error"; key: Key } | { status: "ready"; key: Key; data: Data };

/**
 * The Beauty scope of Explore (S-01): categories, book again, and groups of places (or one list while the market is
 * small). The location and the scope tabs are the shell's (`(tabs)/index.tsx`).
 */
export function ExploreBeauty({
  area,
  onChooseArea,
}: {
  /** undefined: not read yet; null: the whole city. */
  area: string | null | undefined;
  onChooseArea: (code: string | undefined) => void;
}) {
  const { api, t, language } = useApp();
  const router = useRouter();
  const [answer, setState] = useState<State>({ status: "loading" });
  const state: State =
    answer.status !== "loading" && answer.key !== area ? { status: "loading" } : answer;
  const [attempt, setAttempt] = useState(0);
  const saved = useSaved();
  const [bookAgain, setBookAgain] = useState<{ visit: PastVisit; item: SearchItem }[]>([]);
  const serviceNames = useMenuNames(bookAgain.map(({ visit }) => visit));
  useEffect(() => {
    if (area === undefined) return;
    let cancelled = false;
    const where: Filters = area ? { area } : {};
    Promise.all([
      fetchCity(api),
      fetchCategories(api),
      fetchPlaces(api, where, { limit: 20 }),
      fetchPlaces(api, { ...where, date: todayIn(MARKET.timeZone) }, { limit: 4 }),
      fetchPlaces(api, { ...where, atHome: true }, { limit: 4 }),
      fetchPlaces(api, { ...where, sort: "NEWEST" }, { limit: 4 }),
    ])
      .then(([{ city, areas }, categories, all, today, atHome, newest]) => {
        if (!cancelled)
          setState({
            status: "ready",
            key: area,
            data: { city, areas, categories, all, today, atHome, newest },
          });
      })
      .catch(() => !cancelled && setState({ status: "error", key: area }));
    return () => {
      cancelled = true;
    };
  }, [api, area, attempt]);

  useEffect(() => {
    if (!saved.signedIn) return;
    let cancelled = false;
    fetchBookAgain(api)
      .then((list) => !cancelled && setBookAgain(list))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [api, saved.signedIn]);

  const retry = () => {
    setState({ status: "loading" });
    setAttempt((n) => n + 1);
  };
  const open = (item: SearchItem) => router.push(`/b/${item.businessSlug}/${item.locationSlug}`);
  const results = (filters: Filters) =>
    router.push({
      pathname: "/results",
      params: toRecord({ ...filters, area: area ?? undefined }),
    });

  const data = state.status === "ready" ? state.data : undefined;
  const name = (a: AdminArea) => pick(a.nameI18n ?? {}, language) || a.name;
  const cityName = data ? name(data.city) : "";
  const areaName =
    area && data ? name(data.areas.find((a) => a.code === area) ?? data.city) : cityName;

  const total = data ? (data.all.total ?? data.all.items.length) : 0;
  const groups = data
    ? [
        {
          title: t("home.availableToday"),
          page: data.today,
          filters: { date: todayIn(MARKET.timeZone) },
        },
        { title: t("home.atHome"), page: data.atHome, filters: { atHome: true } },
        { title: t("home.newOnBeavent"), page: data.newest, filters: { sort: "NEWEST" as const } },
      ].filter((g) => g.page.items.length >= MIN_PER_GROUP)
    : [];
  const showGroups = total >= MIN_PLACES_FOR_GROUPS && groups.length > 0;

  return (
    <>
      {state.status === "loading" ? (
        <View style={{ gap: space[4] }}>
          <View style={{ flexDirection: "row", gap: space[2] }}>
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} width={90} height={36} />
            ))}
          </View>
          <View style={{ flexDirection: "row", gap: layout.railGap }}>
            {[0, 1].map((i) => (
              <View key={i} style={{ gap: space[2] }}>
                <Skeleton width={CARD_WIDTH} height={CARD_WIDTH * (2 / 3)} />
                <Skeleton width={CARD_WIDTH * 0.8} height={16} />
                <Skeleton width={CARD_WIDTH * 0.5} height={14} />
              </View>
            ))}
          </View>
        </View>
      ) : state.status === "error" ? (
        <EmptyState
          title={t("results.error")}
          action={{ label: t("action.retry"), onPress: retry }}
        />
      ) : (
        <>
          {state.data.categories.length >= MIN_PER_GROUP ? (
            <Section title={t("home.browse")}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: space[2] }}
              >
                {state.data.categories.map((c) => (
                  <Chip
                    key={c.id}
                    label={pick(c.name, language)}
                    selected={false}
                    onPress={() => results({ category: c.code })}
                  />
                ))}
              </ScrollView>
            </Section>
          ) : null}

          {bookAgain.length > 0 ? (
            <Section title={t("home.bookAgain")}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: layout.railGap }}
              >
                {bookAgain.map(({ visit, item }) => (
                  <VenueCard
                    key={visit.locationId}
                    item={item}
                    onPress={() => open(item)}
                    heart={{
                      saved: saved.isSaved(item.locationId),
                      onToggle: () => saved.toggle(item.locationId),
                    }}
                    extra={lastVisitText(
                      {
                        ...visit,
                        lastService:
                          (visit.lastVariantId && serviceNames.get(visit.lastVariantId)?.service) ||
                          visit.lastService,
                      },
                      t,
                    )}
                    action={{
                      label: t("bookAgain.action"),
                      onPress: () =>
                        router.push(`/b/${item.businessSlug}/${item.locationSlug}/book`),
                    }}
                  />
                ))}
              </ScrollView>
            </Section>
          ) : null}

          {total === 0 ? (
            <EmptyState
              title={t("home.empty.title", { city: areaName })}
              body={t("home.empty.body")}
              action={
                area
                  ? {
                      label: t("search.allOf", { city: cityName }),
                      onPress: () => onChooseArea(undefined),
                    }
                  : undefined
              }
            />
          ) : showGroups ? (
            groups.map((g) => (
              <Section
                key={g.title}
                title={g.title}
                action={{ label: t("home.seeAll"), onPress: () => results(g.filters) }}
              >
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ gap: layout.railGap }}
                >
                  {g.page.items.map((item) => (
                    <VenueCard
                      key={item.id}
                      item={item}
                      onPress={() => open(item)}
                      heart={{
                        saved: saved.isSaved(item.locationId),
                        onToggle: () => saved.toggle(item.locationId),
                      }}
                    />
                  ))}
                </ScrollView>
              </Section>
            ))
          ) : (
            <Section title={t("home.allPlaces", { city: areaName })}>
              <View>
                {state.data.all.items.map((item) => (
                  <VenueResultRow
                    key={item.id}
                    item={item}
                    heart={{
                      saved: saved.isSaved(item.locationId),
                      onToggle: () => saved.toggle(item.locationId),
                    }}
                    onOpen={() => open(item)}
                    onBook={(serviceId) =>
                      router.push(
                        `/b/${item.businessSlug}/${item.locationSlug}/book?service=${serviceId}`,
                      )
                    }
                  />
                ))}
              </View>
              {total > state.data.all.items.length ? (
                <Button variant="secondary" label={t("home.seeAll")} onPress={() => results({})} />
              ) : null}
            </Section>
          )}
        </>
      )}
    </>
  );
}
