import { defaultDisplayPreferences, formatDualDate } from "@beavent/calendar";
import { formatDuration } from "@beavent/i18n";
import {
  Banner,
  Button,
  Divider,
  EmptyState,
  RatingInline,
  Screen,
  Section,
  Skeleton,
  StickyActionBar,
  Text,
  useApp,
} from "@beavent/native";
import { layout, radius, space } from "@beavent/ui";
import { calendarLanguage, pick, ratingNumber } from "@beavent/venue";
import { Image } from "expo-image";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { Linking, ScrollView, View } from "react-native";

import { PlaceImage } from "@/components/marketplace/place-image";
import { StarRow } from "@/components/reviews/star-row";
import { useResource, fetchVendor } from "@/vendors/api";
import {
  dualDay,
  fromPriceText,
  packageGuestsText,
  packagePriceText,
  type VendorDetail,
} from "@/vendors/model";

/**
 * A vendor's page (V-03): cover, rating and where it is, what it did before, the packages with all-in prices, the latest
 * reviews and a sticky "Ask for a quote". The date and guests chosen in the list come along, so the page can say whether
 * the vendor is free that day.
 */
export default function VendorScreen() {
  const params = useLocalSearchParams<{
    id: string;
    category?: string;
    date?: string;
    guests?: string;
    area?: string;
  }>();
  const { t, language } = useApp();
  const router = useRouter();
  const { state, reload } = useResource(
    (api) => fetchVendor(api, params.id, params.date || undefined),
    [params.id, params.date],
  );

  if (state.status === "loading")
    return (
      <Screen edges={[]}>
        <Stack.Screen options={{ title: "" }} />
        <Skeleton width="100%" height={220} />
        <View style={{ gap: space[2] }}>
          <Skeleton height={26} width="65%" />
          <Skeleton height={16} width="45%" />
          <Skeleton height={16} width="90%" />
        </View>
        <View style={{ gap: space[3] }}>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} height={48} width="100%" />
          ))}
        </View>
      </Screen>
    );
  if (state.status === "error")
    return (
      <Screen edges={[]}>
        <Stack.Screen options={{ title: "" }} />
        <EmptyState
          icon={state.offline ? "wifiOff" : undefined}
          title={
            state.notFound ? t("eventServices.profile.gone") : t("eventServices.profile.error")
          }
          body={state.offline ? t("error.offline") : undefined}
          action={state.notFound ? undefined : { label: t("action.retry"), onPress: reload }}
        />
      </Screen>
    );

  const vendor = state.data;
  const category = params.category ?? vendor.categories[0]?.code;
  const ask = () =>
    router.push({
      pathname: "/quote-request/new",
      params: {
        vendor: vendor.id,
        ...(category ? { category } : {}),
        ...(params.date ? { date: params.date } : {}),
        ...(params.guests ? { guests: params.guests } : {}),
        ...(params.area ? { area: params.area } : {}),
      },
    });
  const from = fromPriceText(vendor.fromPrice, vendor.fromPricing, language, t);
  const reply = vendor.typicalReplyMinutes
    ? t("eventServices.reply", { time: formatDuration(vendor.typicalReplyMinutes, t) })
    : undefined;
  return (
    <View style={{ flex: 1 }}>
      <Screen edges={[]}>
        <Stack.Screen options={{ title: vendor.name }} />
        <Header vendor={vendor} />
        {vendor.available === false && params.date ? (
          <Banner tone="warning">
            {t("eventServices.profile.busy", {
              name: vendor.name,
              date: dualDay(params.date, language, { weekday: true, year: false }).primary,
            })}
          </Banner>
        ) : null}
        {vendor.gallery.length > 0 ? (
          <Section title={t("eventServices.profile.pastEvents")}>
            <Gallery items={vendor.gallery} />
          </Section>
        ) : null}
        {vendor.packages.length > 0 ? (
          <Section title={t("eventServices.profile.packages")}>
            <Text role="label" tone="muted">
              {t("eventServices.profile.packagesNote")}
            </Text>
            <View style={{ marginHorizontal: -layout.gutter }}>
              {vendor.packages.map((pkg, k) => {
                const facts = [
                  pick(pkg.description, language),
                  packageGuestsText(pkg, t),
                  pkg.hours ? t("eventServices.pkg.hours", { hours: pkg.hours }) : null,
                ]
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <View key={pkg.id}>
                    {k > 0 && <Divider inset={layout.gutter} />}
                    <View
                      accessible
                      accessibilityLabel={`${pick(pkg.name, language)}, ${packagePriceText(pkg, language, t)}`}
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: space[3],
                        paddingVertical: space[3],
                        paddingHorizontal: layout.gutter,
                      }}
                    >
                      <View style={{ flex: 1, gap: space[1] }}>
                        <Text role="body">{pick(pkg.name, language)}</Text>
                        {facts ? (
                          <Text role="bodySmall" tone="muted">
                            {facts}
                          </Text>
                        ) : null}
                      </View>
                      <Text role="bodyStrong" numeric style={{ flexShrink: 0, maxWidth: "45%" }}>
                        {packagePriceText(pkg, language, t)}
                      </Text>
                    </View>
                  </View>
                );
              })}
            </View>
          </Section>
        ) : null}
        <Section title={t("eventServices.profile.terms")}>
          <Text role="body" tone="muted">
            {vendor.freeCancelDays > 0
              ? t("eventServices.profile.termsBody", {
                  percent: vendor.depositPercent,
                  days: vendor.freeCancelDays,
                })
              : t("eventServices.profile.termsNoRefund", { percent: vendor.depositPercent })}
          </Text>
        </Section>
        <Section title={t("eventServices.profile.reviews")}>
          {vendor.reviews.length === 0 ? (
            <Text role="body" tone="muted">
              {t("eventServices.profile.noReviews")}
            </Text>
          ) : (
            <View style={{ gap: space[4] }}>
              {vendor.reviews.map((review) => {
                const when = formatDualDate(
                  review.createdAt,
                  defaultDisplayPreferences(calendarLanguage(language), vendor.timezone),
                  { year: false },
                ).primary;
                return (
                  <View key={review.id} style={{ gap: space[1] }}>
                    <StarRow rating={review.rating} />
                    {review.body ? <Text role="body">{review.body}</Text> : null}
                    <Text role="caption" tone="muted">
                      {[review.author, when].filter(Boolean).join(" · ")}
                    </Text>
                  </View>
                );
              })}
            </View>
          )}
        </Section>
      </Screen>
      <StickyActionBar
        price={from ?? undefined}
        summary={reply}
        label={t("eventServices.profile.ask")}
        onPress={ask}
      />
    </View>
  );
}

function Header({ vendor }: { vendor: VendorDetail }) {
  const { t, language } = useApp();
  const where = [vendor.area, vendor.landmark].filter(Boolean).join(", ");
  const about = pick(vendor.description, language);
  return (
    <View style={{ gap: space[3] }}>
      <PlaceImage
        uri={vendor.coverUrl ?? vendor.logoUrl}
        name={vendor.name}
        width="100%"
        aspectRatio={16 / 10}
      />
      <View style={{ gap: space[2] }}>
        <Text role="headline" accessibilityRole="header">
          {vendor.name}
        </Text>
        <View
          style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space[2] }}
        >
          {vendor.rating !== undefined && vendor.reviewCount > 0 ? (
            <RatingInline
              value={ratingNumber(vendor.rating, language)}
              count={String(vendor.reviewCount)}
              label={`${ratingNumber(vendor.rating, language)}, ${t("reviews.count", { count: vendor.reviewCount })}`}
            />
          ) : null}
          {where ? (
            <Text role="label" tone="muted" style={{ flexShrink: 1 }}>
              {where}
            </Text>
          ) : null}
        </View>
        {about ? <Text role="body">{about}</Text> : null}
        {vendor.phone ? (
          <View style={{ flexDirection: "row" }}>
            <Button
              variant="secondary"
              size="sm"
              icon="phone"
              label={t("eventServices.profile.call")}
              onPress={() => void Linking.openURL(`tel:${vendor.phone}`).catch(() => undefined)}
            />
          </View>
        ) : null}
      </View>
    </View>
  );
}

const THUMB = 120;

/** Photos of past events: three or fewer sit in a row, more scroll sideways (a rail needs three, DD12). */
function Gallery({ items }: { items: VendorDetail["gallery"] }) {
  const { language } = useApp();
  const rail = items.length > 3;
  const photo = (item: VendorDetail["gallery"][number], k: number) => (
    <Image
      key={item.url + k}
      source={{ uri: item.url }}
      accessibilityLabel={pick(item.alt, language) || undefined}
      accessible={Boolean(pick(item.alt, language))}
      contentFit="cover"
      style={
        rail
          ? { width: THUMB, height: THUMB, borderRadius: radius.lg }
          : { flex: 1, aspectRatio: 1, borderRadius: radius.lg }
      }
    />
  );
  return rail ? (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ marginHorizontal: -layout.gutter }}
      contentContainerStyle={{ paddingHorizontal: layout.gutter, gap: space[2] }}
    >
      {items.map(photo)}
    </ScrollView>
  ) : (
    <View style={{ flexDirection: "row", gap: space[2] }}>{items.map(photo)}</View>
  );
}
