import {
  Icon,
  IconButton,
  Screen,
  ScreenScroll,
  ScopeTabs,
  SearchField,
  Text,
  useApp,
} from "@beavent/native";
import { space } from "@beavent/ui";
import { pick } from "@beavent/venue";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";

import { ExploreBeauty } from "../../components/marketplace/explore-beauty";
import { ExploreEvents } from "../../components/marketplace/explore-events";
import { LocationSheet } from "../../components/marketplace/location-sheet";
import { useScope } from "../../hooks/use-scope";
import { fetchCity, rememberArea, rememberedArea, type AdminArea } from "../../lib/places";

/**
 * Explore (C-1): where, search, and what to browse. Two scopes, Beauty and Events, that are never mixed (no "All",
 * MARKETPLACE_NAVIGATION §5.1). The location, the search field and the scope tabs stay put; each scope has its own
 * scroll area, so switching keeps where the person was.
 */
export default function ExploreScreen() {
  const { api, t, language } = useApp();
  const router = useRouter();
  const [scope, setScope] = useScope();
  // A link, a notification or Back can name the scope (`/?scope=events`): it wins over the remembered one.
  const { scope: linked } = useLocalSearchParams<{ scope?: string }>();
  useEffect(() => {
    if (linked === "beauty" || linked === "events") setScope(linked);
    // `setScope` is stable for the session; the link is what changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linked]);
  // undefined: not read yet; null: the whole city.
  const [area, setArea] = useState<string | null | undefined>(undefined);
  const [city, setCity] = useState<{ city: AdminArea; areas: AdminArea[] } | undefined>();
  const [picking, setPicking] = useState(false);

  useEffect(() => {
    let cancelled = false;
    rememberedArea().then((code) => !cancelled && setArea(code ?? null));
    fetchCity(api)
      .then((found) => !cancelled && setCity(found))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [api]);

  const choose = (code: string | undefined) => {
    setArea(code ?? null);
    void rememberArea(code ?? "");
  };

  const name = (a: AdminArea) => pick(a.nameI18n ?? {}, language) || a.name;
  const cityName = city ? name(city.city) : "";
  const areaName =
    area && city ? name(city.areas.find((a) => a.code === area) ?? city.city) : cityName;

  const header = (
    <View style={{ gap: space[3] }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space[2] }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${t("explore.location")}: ${areaName}`}
          onPress={() => city && setPicking(true)}
          style={{
            flex: 1,
            flexDirection: "row",
            alignItems: "center",
            gap: space[2],
            minHeight: 48,
          }}
        >
          <Icon name="pin" tone="primary" />
          <Text role="label" lines={1} style={{ flexShrink: 1 }}>
            {areaName || t("explore.location")}
          </Text>
          <Icon name="chevronDown" size="sm" />
        </Pressable>
        <IconButton icon="bell" label={t("inbox.title")} onPress={() => router.push("/inbox")} />
      </View>
      <Text role="display" accessibilityRole="header">
        {scope === "events"
          ? t("explore.title.events", { city: cityName })
          : t("explore.title.beauty")}
      </Text>
      <ScopeTabs
        label={t("explore.scope.label")}
        value={scope}
        onChange={setScope}
        tabs={[
          { value: "beauty", label: t("explore.scope.beauty") },
          { value: "events", label: t("explore.scope.events") },
        ]}
      />
      <SearchField
        placeholder={t(scope === "events" ? "search.placeholder.events" : "search.placeholder")}
        subtitle={[areaName, t("search.anyDate")].filter(Boolean).join(" · ")}
        onPress={() => router.push("/search")}
        filterLabel={t("filter.label")}
        onFilterPress={() =>
          router.push(
            scope === "events"
              ? { pathname: "/results", params: { scope: "events", ...(area ? { area } : {}) } }
              : { pathname: "/results", params: { sheet: "1", ...(area ? { area } : {}) } },
          )
        }
      />
    </View>
  );

  return (
    <Screen inTabs scroll={false} header={header}>
      <ScreenScroll inTabs hidden={scope !== "beauty"}>
        <ExploreBeauty area={area} onChooseArea={choose} />
      </ScreenScroll>
      <ScreenScroll inTabs hidden={scope !== "events"}>
        <ExploreEvents
          area={area}
          areaName={areaName}
          cityName={cityName}
          onChooseArea={choose}
          onBrowseBeauty={() => setScope("beauty")}
        />
      </ScreenScroll>

      {city ? (
        <LocationSheet
          visible={picking}
          city={city.city}
          areas={city.areas}
          selected={area ?? undefined}
          onSelect={choose}
          onClose={() => setPicking(false)}
        />
      ) : null}
    </Screen>
  );
}
