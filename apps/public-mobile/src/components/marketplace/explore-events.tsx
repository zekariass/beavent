import {
  Button,
  Chip,
  EmptyState,
  GradientBand,
  ListRow,
  Section,
  Skeleton,
  Text,
  useApp,
} from "@beavent/native";
import { space } from "@beavent/ui";
import {
  addDays,
  pick,
  resultHref,
  todayIn,
  toRecord,
  type Filters,
  type SearchItem,
  type SearchPage,
  searchTitle,
} from "@beavent/venue";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";

import { fetchCategories, fetchEvents, MARKET, type Category } from "../../lib/places";
import { EventCard } from "./event-card";
import { DateBadge } from "./date-badge";
import { eventLines } from "./event-text";
import { EventResultRow } from "./event-result-row";
import { PlaceImage } from "./place-image";
import { Rail } from "./rail";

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
      <>
        <EventServicesEntry />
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
      </>
    );
  }

  const { all, categories } = state;
  const total = all.total ?? all.items.length;
  if (total === 0) {
    return (
      <>
        <EventServicesEntry />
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
      </>
    );
  }

  const today = todayIn(MARKET.timeZone);
  const rail = total >= MIN_EVENTS_FOR_RAIL && all.items.length >= MIN_CHIPS;
  const open = (item: SearchItem) => router.push(resultHref(item) as never);
  const [featured, ...others] = all.items;
  return (
    <>
      <EventServicesEntry />
      <Rail gap={space[2]}>
        <Chip label={t("home.today")} selected={false} onPress={() => results({ date: today })} />
        <Chip
          label={t("events.chip.tomorrow")}
          selected={false}
          onPress={() => results({ date: addDays(today, 1) })}
        />
      </Rail>

      {featured ? <FeaturedBand item={featured} onOpen={() => open(featured)} /> : null}

      {rail ? (
        <Section
          title={t("events.upcoming")}
          action={{ label: t("home.seeAll"), onPress: () => results({}) }}
        >
          <Rail>
            {others.slice(0, 8).map((item) => (
              <EventCard key={item.id} item={item} onPress={() => open(item)} />
            ))}
          </Rail>
        </Section>
      ) : others.length > 0 ? (
        <Section title={t("events.allIn", { city: areaName })}>
          <View>
            {others.map((item) => (
              <EventResultRow key={item.id} item={item} onOpen={() => open(item)} />
            ))}
          </View>
          {total > all.items.length ? (
            <Button variant="secondary" label={t("home.seeAll")} onPress={() => results({})} />
          ) : null}
        </Section>
      ) : null}

      {categories.length >= MIN_CHIPS ? (
        <Section title={t("events.browseKind")}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[2] }}>
            {categories.map((c) => (
              <Chip
                key={c.id}
                label={pick(c.name, language)}
                selected={false}
                onPress={() => results({ category: c.code })}
              />
            ))}
          </View>
        </Section>
      ) : null}
    </>
  );
}

/**
 * The featured event (Figma Cards › Featured band): the soonest event on the brand gradient, its photo with the date,
 * the name in the display face, when and where, the all-in "from" price and the one action. A brand moment, once on the
 * screen; the action is the raised secondary button, never a gradient one on the gradient.
 */
function FeaturedBand({ item, onOpen }: { item: SearchItem; onOpen: () => void }) {
  const { t, language, display } = useApp();
  const title = searchTitle(item, language);
  const { when, where, price } = eventLines(item, language, t, display);
  return (
    <GradientBand rounded>
      <Text role="label" tone="onGradient">
        {t("events.featured")}
      </Text>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={[title, when, where, price].filter(Boolean).join(", ")}
        onPress={onOpen}
        style={{ gap: space[3] }}
      >
        <View>
          <PlaceImage
            uri={item.imageVariants.w960 ?? item.imageUrl}
            name={title}
            width="100%"
            aspectRatio={16 / 10}
          />
          {item.nextStartsAt && item.timezone ? (
            <View style={{ position: "absolute", top: space[2], start: space[2] }}>
              <DateBadge startsAt={item.nextStartsAt} timeZone={item.timezone} />
            </View>
          ) : null}
        </View>
        <Text role="headline" tone="onGradient" lines={3}>
          {title}
        </Text>
        {when || where ? (
          <Text role="body" tone="onGradient" lines={3}>
            {[when, where].filter(Boolean).join(" · ")}
          </Text>
        ) : null}
      </Pressable>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space[3] }}>
        {price ? (
          <Text role="title2" tone="onGradient" style={{ flex: 1 }} numeric>
            {price}
          </Text>
        ) : (
          <View style={{ flex: 1 }} />
        )}
        <Button variant="secondary" label={t("tickets.bar.get")} onPress={onOpen} />
      </View>
    </GradientBand>
  );
}

/**
 * The way into event services (V-01): flowers, food and photos for an event of your own. A quiet row, not a banner, so
 * the featured event stays the one brand moment of the screen.
 */
function EventServicesEntry() {
  const { t } = useApp();
  const router = useRouter();
  return (
    <View style={{ marginHorizontal: -space[4] }}>
      <ListRow
        title={t("eventServices.entry.title")}
        subtitle={t("eventServices.entry.body")}
        leadingIcon="sparkles"
        leadingBadge
        chevron
        onPress={() => router.push("/vendors")}
      />
    </View>
  );
}
