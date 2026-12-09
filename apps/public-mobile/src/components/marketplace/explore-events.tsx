import { Button, Chip, EmptyState, Section, Skeleton, useApp } from "@beavent/native";
import { layout, space } from "@beavent/ui";
import {
  addDays,
  pick,
  resultHref,
  todayIn,
  toRecord,
  type Filters,
  type SearchItem,
  type SearchPage,
} from "@beavent/venue";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { ScrollView, View } from "react-native";

import { fetchCategories, fetchEvents, MARKET, type Category } from "../../lib/places";
import { EventCard } from "./event-card";
import { EventResultRow } from "./event-result-row";

// `key` is the area the answer is for; an answer for another area counts as still loading.
type State =
  | { status: "loading" }
  | { status: "error"; key: string | null | undefined }
  | { status: "ready"; key: string | null | undefined; all: SearchPage; categories: Category[] };

const MIN_CHIPS = 3;
/** Below this many events a rail would only repeat the list (DD12): one list of everything instead. */
const MIN_EVENTS_FOR_RAIL = 8;

/**
 * The Events scope of Explore (E-01): when (date chips), what (category chips) and what is coming up. Pilot inventory
 * is small (3–5 organizers), so below the DD12 minimum for rails the normal view is one list of every upcoming event,
 * soonest first. The location and the scope tabs are the shell's (`(tabs)/index.tsx`).
 */
export function ExploreEvents({
  area,
  areaName,
  cityName,
  onChooseArea,
  onBrowseBeauty,
}: {
  area: string | null | undefined;
  areaName: string;
  cityName: string;
  onChooseArea: (code: string | undefined) => void;
  onBrowseBeauty: () => void;
}) {
  const { api, t, language } = useApp();
  const router = useRouter();
  const [answer, setState] = useState<State>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const state: State =
    answer.status !== "loading" && answer.key !== area ? { status: "loading" } : answer;

  useEffect(() => {
    if (area === undefined) return;
    let cancelled = false;
    Promise.all([
      fetchEvents(api, area ? { area } : {}, { limit: 20 }),
      fetchCategories(api, "EVENT"),
    ])
      .then(
        ([all, categories]) =>
          !cancelled && setState({ status: "ready", key: area, all, categories }),
      )
      .catch(() => !cancelled && setState({ status: "error", key: area }));
    return () => {
      cancelled = true;
    };
  }, [api, area, attempt]);

  const results = (filters: Filters) =>
    router.push({
      pathname: "/results",
      params: toRecord({ ...filters, scope: "events", area: area ?? undefined }),
    });

  if (state.status === "loading") {
    return (
      <View style={{ gap: space[4] }}>
        <View style={{ flexDirection: "row", gap: space[2] }}>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} width={90} height={36} />
          ))}
        </View>
        {[0, 1, 2, 3].map((i) => (
          <View key={i} style={{ flexDirection: "row", gap: space[4] }}>
            <Skeleton width={104} height={104} />
            <View style={{ flex: 1, gap: space[2] }}>
              <Skeleton height={20} width="70%" />
              <Skeleton height={16} width="50%" />
              <Skeleton height={16} width="35%" />
            </View>
          </View>
        ))}
      </View>
    );
  }
  if (state.status === "error") {
    return (
      <EmptyState
        title={t("results.error")}
        action={{
          label: t("action.retry"),
          onPress: () => {
            setState({ status: "loading" });
            setAttempt((n) => n + 1);
          },
        }}
      />
    );
  }

  const { all, categories } = state;
  const total = all.total ?? all.items.length;
  if (total === 0) {
    return (
      <EmptyState
        title={t("events.empty.title", { city: areaName })}
        body={t("events.empty.body")}
        action={
          area
            ? {
                label: t("search.allOf", { city: cityName }),
                onPress: () => onChooseArea(undefined),
              }
            : { label: t("events.empty.beauty"), onPress: onBrowseBeauty }
        }
      />
    );
  }

  const today = todayIn(MARKET.timeZone);
  const rail = total >= MIN_EVENTS_FOR_RAIL && all.items.length >= MIN_CHIPS;
  const open = (item: SearchItem) => router.push(resultHref(item) as never);
  return (
    <>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: space[2] }}
      >
        <Chip label={t("home.today")} selected={false} onPress={() => results({ date: today })} />
        <Chip
          label={t("events.chip.tomorrow")}
          selected={false}
          onPress={() => results({ date: addDays(today, 1) })}
        />
      </ScrollView>

      {categories.length >= MIN_CHIPS ? (
        <Section title={t("home.browse")}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: space[2] }}
          >
            {categories.map((c) => (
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

      {rail ? (
        <Section
          title={t("events.upcoming")}
          action={{ label: t("home.seeAll"), onPress: () => results({}) }}
        >
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: layout.railGap }}
          >
            {all.items.slice(0, 8).map((item) => (
              <EventCard key={item.id} item={item} onPress={() => open(item)} />
            ))}
          </ScrollView>
        </Section>
      ) : (
        <Section title={t("events.allIn", { city: areaName })}>
          <View>
            {all.items.map((item) => (
              <EventResultRow key={item.id} item={item} onOpen={() => open(item)} />
            ))}
          </View>
          {total > all.items.length ? (
            <Button variant="secondary" label={t("home.seeAll")} onPress={() => results({})} />
          ) : null}
        </Section>
      )}
    </>
  );
}
