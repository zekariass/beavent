import { EmptyState, Icon, Screen, ScreenTitle, Skeleton, Text, useApp } from "@beavent/native";
import { layout, space } from "@beavent/ui";
import { pick } from "@beavent/venue";
import { Stack, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";

import { InsetDivider } from "@/components/vendors/lines";
import { PlaceImage } from "@/components/marketplace/place-image";
import { fetchCity } from "@/lib/places";
import { fetchCategoryPreviews, useResource, type CategoryPreview } from "@/vendors/api";
import { fromPriceText } from "@/vendors/model";

const THUMB = 56;

/**
 * Event services (V-01): the kinds of vendor for a wedding, a graduation or a company day, each with how many there are
 * and what it costs from. A row opens the vendors of that kind (V-02). One quiet list, no cards (DD9).
 */
export default function EventServicesScreen() {
  const { t, language, api } = useApp();
  const router = useRouter();
  const { state, reload } = useResource((client) => fetchCategoryPreviews(client), []);
  const [city, setCity] = useState("");
  useEffect(() => {
    let cancelled = false;
    fetchCity(api)
      .then(
        (found) =>
          !cancelled && setCity(pick(found.city.nameI18n ?? {}, language) || found.city.name),
      )
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [api, language]);

  const header = <Stack.Screen options={{ title: "" }} />;
  const intro = (
    <View style={{ gap: space[3] }}>
      <ScreenTitle>{t("eventServices.entry.title")}</ScreenTitle>
      <Text role="body" tone="muted">
        {t("eventServices.intro")}
      </Text>
    </View>
  );

  if (state.status === "loading")
    return (
      <Screen edges={[]}>
        {header}
        {intro}
        <View style={{ gap: space[4] }}>
          {[0, 1, 2, 3, 4].map((i) => (
            <View key={i} style={{ flexDirection: "row", gap: space[4], alignItems: "center" }}>
              <Skeleton width={THUMB} height={THUMB} />
              <View style={{ flex: 1, gap: space[2] }}>
                <Skeleton height={20} width="45%" />
                <Skeleton height={16} width="70%" />
              </View>
            </View>
          ))}
        </View>
      </Screen>
    );
  if (state.status === "error")
    return (
      <Screen edges={[]}>
        {header}
        {intro}
        <EmptyState
          icon={state.offline ? "wifiOff" : undefined}
          title={t("eventServices.error")}
          body={state.offline ? t("error.offline") : undefined}
          action={{ label: t("action.retry"), onPress: reload }}
        />
      </Screen>
    );

  const found = state.data.filter((p) => p.count > 0 || p.more);
  return (
    <Screen edges={[]}>
      {header}
      {intro}
      {found.length === 0 ? (
        <EmptyState
          title={t("eventServices.categories.empty.title")}
          body={t("eventServices.categories.empty.body")}
        />
      ) : (
        <View style={{ marginHorizontal: -layout.gutter }}>
          {found.map((preview, k) => (
            <View key={preview.category.id}>
              {k > 0 && <InsetDivider />}
              <CategoryRow
                preview={preview}
                city={city}
                onPress={() =>
                  router.push({
                    pathname: "/vendors/[category]",
                    params: { category: preview.category.code },
                  })
                }
              />
            </View>
          ))}
        </View>
      )}
    </Screen>
  );
}

function CategoryRow({
  preview,
  city,
  onPress,
}: {
  preview: CategoryPreview;
  city: string;
  onPress: () => void;
}) {
  const { t, language } = useApp();
  const name = pick(preview.category.name, language);
  const vendors = preview.more
    ? t(city ? "eventServices.vendorsMoreIn" : "eventServices.vendorsMore", {
        count: preview.count,
        city,
      })
    : t(city ? "eventServices.vendorsIn" : "eventServices.vendors", { count: preview.count, city });
  const from = preview.from
    ? fromPriceText(preview.from.money, preview.from.pricing, language, t)
    : null;
  const line = [vendors, from].filter(Boolean).join(" · ");
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`${name}, ${line}`}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: space[4],
        paddingVertical: space[3],
        paddingHorizontal: layout.gutter,
        minHeight: layout.rowMinHeight,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <PlaceImage uri={preview.coverUrl} name={name} width={THUMB} height={THUMB} />
      <View style={{ flex: 1, gap: space[1] }}>
        <Text role="title2" lines={2}>
          {name}
        </Text>
        <Text role="label" tone="muted" lines={2}>
          {line}
        </Text>
      </View>
      <Icon name="chevron" size="sm" tone="textMuted" />
    </Pressable>
  );
}
