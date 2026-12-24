import { useLocalSearchParams, useRouter, Stack } from "expo-router";
import { Image } from "expo-image";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import { Linking, Pressable, ScrollView, Share, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { WEEKDAYS } from "@beavent/calendar";
import {
  Button,
  Divider,
  DualLine,
  EmptyState,
  IconButton,
  ListRow,
  Screen,
  Section,
  ServiceRow,
  SkeletonRows,
  Skeleton,
  StickyActionBar,
  Text,
  useApp,
  webUrl,
} from "@beavent/native";
import { layout, radius, space } from "@beavent/ui";
import {
  calendarLanguage,
  directionsUrl,
  dualClock,
  durationText,
  openStatus,
  pick,
  policySentences,
  price,
  priceText,
  serviceFacts,
  venueFacts,
  weekHours,
  type ReviewPage,
  type Venue,
  type VenueService,
} from "@beavent/venue";
import { formatDuration } from "@beavent/i18n";

import { RatingLine } from "../../../../components/reviews/rating-line";
import { ReviewsSection } from "../../../../components/reviews/reviews-section";
import { useFollowing } from "../../../../hooks/use-following";
import { useGiftCardOffer } from "../../../../hooks/use-gift-card-offer";
import { useSaved } from "../../../../hooks/use-saved";

type Load =
  | { state: "loading" }
  | { state: "error" }
  | { state: "missing" }
  | { state: "ready"; venue: Venue };

/**
 * Venue page (S-04), opened from a shared link or QR code (`beavent://b/<business>/<location>`, and the same path on
 * the web domain once universal links exist). Same content and wording as the web page: both use @beavent/venue.
 * Online booking arrives in step 2.4; until then the action is calling the venue.
 */
export default function VenueScreen() {
  const { business, location } = useLocalSearchParams<{ business: string; location: string }>();
  const { api, t } = useApp();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    api
      .GET("/v1/public/venues/{businessSlug}/{locationSlug}", {
        params: { path: { businessSlug: business!, locationSlug: location! } },
      })
      .then(({ data, response }) => {
        if (cancelled) return;
        setLoad(
          data
            ? { state: "ready", venue: data }
            : { state: response.status === 404 ? "missing" : "error" },
        );
      })
      .catch(() => !cancelled && setLoad({ state: "error" }));
    return () => {
      cancelled = true;
    };
  }, [api, business, location, attempt]);
  const retry = () => {
    setLoad({ state: "loading" });
    setAttempt((n) => n + 1);
  };

  if (load.state === "loading")
    return (
      <Screen edges={[]}>
        <Stack.Screen options={{ title: "" }} />
        <Skeleton height={220} rounded="lg" />
        <Skeleton height={32} width="70%" />
        <SkeletonRows count={4} />
      </Screen>
    );
  if (load.state === "missing")
    return (
      <Screen edges={[]}>
        <Stack.Screen options={{ title: "" }} />
        <EmptyState title={t("venue.notFound")} />
      </Screen>
    );
  if (load.state === "error")
    return (
      <Screen edges={[]}>
        <Stack.Screen options={{ title: "" }} />
        <EmptyState
          title={t("venue.error")}
          action={{ label: t("action.retry"), onPress: retry }}
        />
      </Screen>
    );
  return <VenueContent venue={load.venue} />;
}

function VenueContent({ venue }: { venue: Venue }) {
  const { t, language, colors } = useApp();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const saved = useSaved();
  const following = useFollowing();
  const giftCards = useGiftCardOffer(venue.locationId);
  const status = openStatus(venue, new Date());
  const until = status.until ? dualClock(status.until, language) : null;
  const [photoIndex, setPhotoIndex] = useState(0);
  const photo = venue.gallery[photoIndex];
  const facts = venueFacts(venue, t);
  const sentences = policySentences(venue, language, t);
  const directions = directionsUrl(venue);
  const names = WEEKDAYS[calendarLanguage(language)];
  const meta = [pick(venue.category, language), pick(venue.area, language)]
    .filter(Boolean)
    .join(" · ");
  const named = venue.groups.filter((g) => g.id);
  const [reviewSummary, setReviewSummary] = useState<ReviewPage["summary"] | null>(null);
  // Services chosen on this page go to the booking flow as its starting point (Figma M-VN-01 sticky bar).
  const [chosen, setChosen] = useState<string[]>([]);
  const allServices = venue.groups.flatMap((g) => g.services);
  const picked = allServices.filter((svc) => chosen.includes(svc.id));
  const currency = picked[0]?.variants[0]?.currency ?? "ETB";
  const total = picked.reduce((sum, svc) => sum + svc.variants[0]!.priceMinMinor, 0);
  const minutes = picked.reduce((sum, svc) => sum + svc.variants[0]!.durationMinutes, 0);
  const varies = picked.some(
    (svc) =>
      svc.variants.length > 1 ||
      svc.variants[0]!.priceMinMinor !== svc.variants[0]!.priceMaxMinor ||
      svc.variants[0]!.priceType === "FROM",
  );
  const bookRoute = {
    pathname: "/b/[business]/[location]/book",
    params: { business: venue.businessSlug, location: venue.locationSlug },
  } as const;

  // Tabs scroll to their section (Figma M-VN-01: Services · Team · Reviews · About).
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const [offsets, setOffsets] = useState<Record<string, number>>({});
  const mark = (key: string) => ({
    onLayout: (e: { nativeEvent: { layout: { y: number } } }) => {
      const y = e.nativeEvent.layout.y;
      setOffsets((current) => (current[key] === y ? current : { ...current, [key]: y }));
    },
  });
  const [tab, setTab] = useState("services");
  const tabs = [
    { key: "services", label: t("venue.services") },
    ...(venue.team.length > 0 ? [{ key: "team", label: t("venue.team") }] : []),
    { key: "reviews", label: t("reviews.title") },
    { key: "about", label: t("venue.about") },
  ];
  const goTo = (key: string) => {
    setTab(key);
    scroller.current?.scrollTo({
      y: Math.max(0, (offsets[key] ?? 0) - space[4]),
      animated: true,
    });
  };

  const heroHeight = Math.min(width, layout.maxContentWidth) * 0.82;
  const share = () =>
    void Share.share({
      message: `${venue.businessName} · ${webUrl(`/b/${venue.businessSlug}/${venue.locationSlug}`)}`,
    }).catch(() => undefined);

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <Stack.Screen options={{ headerShown: false }} />
      <ScrollView
        ref={scroller}
        contentInsetAdjustmentBehavior="never"
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingBottom: layout.sectionGap }}
      >
        <View style={{ alignSelf: "center", width: "100%", maxWidth: layout.maxContentWidth }}>
          <View>
            {photo ? (
              <Image
                source={{ uri: photo.variants.w960 ?? photo.url }}
                accessibilityLabel={
                  pick(photo.alt, language) ||
                  t("venue.photoAlt", {
                    n: photoIndex + 1,
                    total: venue.gallery.length,
                    name: venue.businessName,
                  })
                }
                style={{ width: "100%", height: heroHeight, backgroundColor: colors.surface }}
                contentFit="cover"
              />
            ) : (
              <View
                aria-hidden
                style={{
                  width: "100%",
                  height: heroHeight,
                  backgroundColor: colors.surface,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Text role="display" tone="subtle">
                  {venue.businessName.slice(0, 1)}
                </Text>
              </View>
            )}
            <View
              style={{
                position: "absolute",
                top: insets.top + space[2],
                start: layout.gutter,
                end: layout.gutter,
                flexDirection: "row",
                alignItems: "center",
                gap: space[2],
              }}
            >
              <IconButton
                icon="back"
                label={t("booking.back")}
                onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))}
              />
              <View style={{ flex: 1 }} />
              <IconButton icon="share" label={t("action.share")} onPress={share} />
              {venue.listed ? (
                <IconButton
                  icon={saved.isSaved(venue.locationId) ? "heartFilled" : "heart"}
                  label={`${saved.isSaved(venue.locationId) ? t("save.remove") : t("save.add")}: ${venue.businessName}`}
                  onPress={() => saved.toggle(venue.locationId)}
                />
              ) : null}
            </View>
          </View>

          <View
            style={{
              paddingHorizontal: layout.gutter,
              gap: layout.sectionGap,
              paddingTop: space[3],
            }}
          >
            {venue.gallery.length > 1 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={{ marginHorizontal: -layout.gutter }}
                contentContainerStyle={{ paddingHorizontal: layout.gutter, gap: space[2] }}
              >
                {venue.gallery.slice(0, 8).map((g, i) => (
                  <Pressable
                    key={g.url}
                    accessibilityRole="button"
                    accessibilityLabel={
                      pick(g.alt, language) ||
                      t("venue.photoAlt", {
                        n: i + 1,
                        total: venue.gallery.length,
                        name: venue.businessName,
                      })
                    }
                    accessibilityState={{ selected: i === photoIndex }}
                    onPress={() => setPhotoIndex(i)}
                    style={{ opacity: i === photoIndex ? 1 : 0.7 }}
                  >
                    <Image
                      source={{ uri: g.variants.w320 ?? g.url }}
                      style={{ width: 72, height: 60, borderRadius: radius.md }}
                      contentFit="cover"
                    />
                  </Pressable>
                ))}
              </ScrollView>
            ) : null}

            <View style={{ gap: space[2] }}>
              <Text role="display" accessibilityRole="header">
                {venue.businessName}
              </Text>
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: space[2],
                }}
              >
                {reviewSummary ? (
                  <RatingLine average={reviewSummary.average} count={reviewSummary.count} />
                ) : null}
                {meta ? (
                  <Text role="label" tone="muted">
                    {meta}
                  </Text>
                ) : null}
              </View>
              {venue.landmark ? <Text role="body">{venue.landmark}</Text> : null}
              <View style={{ flexDirection: "row", alignItems: "center", gap: space[2] }}>
                <View
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: radius.full,
                    backgroundColor: status.open ? colors.success : colors.textSubtle,
                  }}
                />
                <Text role="label" tone="muted" style={{ flexShrink: 1 }}>
                  {status.open && until
                    ? `${t("venue.openUntil", { time: until.primary })} (${until.secondary})`
                    : t("venue.closedNow")}
                </Text>
              </View>
              {facts.length > 0 ? (
                <Text role="caption" tone="muted">
                  {facts.join(" · ")}
                </Text>
              ) : null}
              <View
                style={{
                  flexDirection: "row",
                  flexWrap: "wrap",
                  gap: space[2],
                  paddingTop: space[1],
                }}
              >
                {directions ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    label={t("venue.directions")}
                    onPress={() => Linking.openURL(directions)}
                  />
                ) : null}
                {venue.phone ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    label={t("venue.call")}
                    onPress={() => Linking.openURL(`tel:${venue.phone}`)}
                  />
                ) : null}
                <Button
                  variant="secondary"
                  size="sm"
                  label={
                    following.isFollowing(venue.businessSlug)
                      ? t("follow.following")
                      : t("follow.add")
                  }
                  onPress={() => following.toggle(venue.businessSlug)}
                />
              </View>
            </View>

            <View
              accessibilityRole="tablist"
              style={{ flexDirection: "row", gap: space[5], marginTop: -space[2] }}
            >
              {tabs.map((item) => (
                <Pressable
                  key={item.key}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: tab === item.key }}
                  onPress={() => goTo(item.key)}
                  style={{
                    minHeight: 48,
                    justifyContent: "center",
                    borderBottomWidth: 2,
                    borderBottomColor: tab === item.key ? colors.primary : "transparent",
                  }}
                >
                  <Text
                    role={tab === item.key ? "labelStrong" : "label"}
                    tone={tab === item.key ? "default" : "muted"}
                  >
                    {item.label}
                  </Text>
                </Pressable>
              ))}
            </View>

            <View {...mark("services")}>
              <Section title={t("venue.services")}>
                {venue.groups.length === 0 ? (
                  <Text role="body" tone="muted">
                    {t("venue.noServices")}
                  </Text>
                ) : (
                  venue.groups.map((group) => (
                    <View key={group.id ?? "other"} style={{ gap: space[1] }}>
                      {group.id || named.length > 0 ? (
                        <Text role="title2">
                          {group.id ? pick(group.name, language) : t("venue.otherServices")}
                        </Text>
                      ) : null}
                      {group.services.map((service, index) => (
                        <View key={service.id}>
                          {index > 0 && <Divider inset={0} />}
                          <ServiceItem
                            service={service}
                            selected={chosen.includes(service.id)}
                            canChoose={venue.onlineBooking}
                            onToggle={() =>
                              setChosen((list) =>
                                list.includes(service.id)
                                  ? list.filter((id) => id !== service.id)
                                  : [...list, service.id],
                              )
                            }
                          />
                        </View>
                      ))}
                    </View>
                  ))
                )}
              </Section>
            </View>

            {giftCards ? (
              <Button
                flush
                variant="tertiary"
                label={t("giftcards.buy.link")}
                onPress={() =>
                  router.push(`/b/${venue.businessSlug}/${venue.locationSlug}/gift-cards`)
                }
              />
            ) : null}

            {venue.team.length > 0 ? (
              <View {...mark("team")}>
                <Section title={t("venue.team")}>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={{ gap: space[5] }}
                  >
                    {venue.team.map((person) => (
                      <View
                        key={person.id}
                        style={{ width: 88, alignItems: "center", gap: space[2] }}
                      >
                        {person.photo ? (
                          <Image
                            source={{ uri: person.photo.variants.w320 ?? person.photo.url }}
                            style={{
                              width: 64,
                              height: 64,
                              borderRadius: radius.full,
                              backgroundColor: colors.surface,
                            }}
                            accessibilityLabel={person.displayName}
                          />
                        ) : (
                          <View
                            aria-hidden
                            style={{
                              width: 64,
                              height: 64,
                              borderRadius: radius.full,
                              backgroundColor: colors.surface,
                              alignItems: "center",
                              justifyContent: "center",
                            }}
                          >
                            <Text role="title2" tone="muted">
                              {person.displayName.slice(0, 1)}
                            </Text>
                          </View>
                        )}
                        <View style={{ alignItems: "center" }}>
                          <Text role="labelStrong" style={{ textAlign: "center" }}>
                            {person.displayName}
                          </Text>
                          {person.jobTitle ? (
                            <Text role="caption" tone="muted" style={{ textAlign: "center" }}>
                              {person.jobTitle}
                            </Text>
                          ) : null}
                        </View>
                      </View>
                    ))}
                  </ScrollView>
                </Section>
              </View>
            ) : null}

            <View {...mark("reviews")}>
              <ReviewsSection
                business={venue.businessSlug}
                location={venue.locationSlug}
                businessName={venue.businessName}
                onLoaded={(page) => setReviewSummary(page.summary)}
              />
            </View>

            <View {...mark("about")}>
              <Section title={t("venue.about")}>
                {pick(venue.description, language) ? (
                  <Text role="body">{pick(venue.description, language)}</Text>
                ) : null}
                <Text role="title2">{t("venue.hours")}</Text>
                <View>
                  {weekHours(venue).map((day, index) => (
                    <View key={day.isoWeekday}>
                      {index > 0 && <Divider inset={0} />}
                      <View
                        style={{
                          flexDirection: "row",
                          justifyContent: "space-between",
                          gap: space[4],
                          paddingVertical: space[3],
                        }}
                      >
                        <Text
                          role={day.isoWeekday === status.today ? "bodyStrong" : "body"}
                          tone={day.isoWeekday === status.today ? "default" : "muted"}
                        >
                          {names[day.isoWeekday - 1]}
                        </Text>
                        <View style={{ alignItems: "flex-end", gap: space[1] }}>
                          {day.ranges.length === 0 ? (
                            <Text role="body" tone="muted">
                              {t("venue.closed")}
                            </Text>
                          ) : (
                            day.ranges.map((r) => (
                              <DualLine
                                key={r.opens}
                                value={{
                                  primary: `${dualClock(r.opens, language).primary} – ${dualClock(r.closes, language).primary}`,
                                  secondary: `${dualClock(r.opens, language).secondary} – ${dualClock(r.closes, language).secondary}`,
                                }}
                              />
                            ))
                          )}
                        </View>
                      </View>
                    </View>
                  ))}
                </View>
                {venue.addressLine ? <Text role="body">{venue.addressLine}</Text> : null}
                {sentences.length > 0 ? (
                  <View style={{ gap: space[2] }}>
                    <Text role="title2">{t("venue.policies")}</Text>
                    {sentences.map((sentence) => (
                      <Text key={sentence} role="body">
                        {sentence}
                      </Text>
                    ))}
                  </View>
                ) : null}
              </Section>
            </View>

            {venue.otherLocations.length > 0 ? (
              <Section title={t("venue.otherLocations")}>
                <View style={{ marginHorizontal: -space[4] }}>
                  {venue.otherLocations.map((o) => (
                    <ListRow
                      key={o.slug}
                      title={o.name}
                      subtitle={o.landmark ?? undefined}
                      chevron
                      onPress={() => Linking.openURL(`beavent://b/${venue.businessSlug}/${o.slug}`)}
                    />
                  ))}
                </View>
              </Section>
            ) : null}
          </View>
        </View>
      </ScrollView>

      {venue.onlineBooking ? (
        picked.length > 0 ? (
          <StickyActionBar
            price={
              varies
                ? t("venue.from", { price: price(total, currency, language) })
                : price(total, currency, language)
            }
            summary={`${t("booking.services.count", { count: picked.length })} · ${formatDuration(minutes, t)}`}
            label={t("venue.chooseTime")}
            onPress={() =>
              router.push({
                ...bookRoute,
                params: { ...bookRoute.params, service: chosen.join(",") },
              })
            }
          />
        ) : (
          <StickyActionBar
            label={
              venue.policy.requiresApproval ? t("booking.review.requestBook") : t("booking.bookNow")
            }
            onPress={() => router.push(bookRoute)}
          />
        )
      ) : venue.phone ? (
        <StickyActionBar
          label={t("venue.callToBook")}
          onPress={() => Linking.openURL(`tel:${venue.phone}`)}
        />
      ) : null}
    </View>
  );
}

function ServiceItem({
  service,
  selected,
  canChoose,
  onToggle,
}: {
  service: VenueService;
  selected: boolean;
  canChoose: boolean;
  onToggle: () => void;
}) {
  const { t, language } = useApp();
  const [open, setOpen] = useState(false);
  const extra = serviceFacts(service, t);
  const description = pick(service.description, language);
  const aftercare = pick(service.aftercare, language);
  const name = pick(service.name, language);
  const priceLabel = priceText(service.variants, language, t);
  const details = open ? (
    <View style={{ gap: space[3], paddingVertical: space[2] }}>
      {description ? (
        <Text role="body" tone="muted">
          {description}
        </Text>
      ) : null}
      {service.requiresPatchTest ? <Text role="label">{t("venue.patchTest")}</Text> : null}
      {service.variants.length > 1
        ? service.variants.map((v) => (
            <View
              key={v.id}
              style={{ flexDirection: "row", justifyContent: "space-between", gap: space[4] }}
            >
              <View style={{ flex: 1 }}>
                <Text role="body">{pick(v.name, language)}</Text>
                <Text role="caption" tone="muted">
                  {formatDuration(v.durationMinutes, t)}
                </Text>
              </View>
              <Text role="bodyStrong">{priceText([v], language, t)}</Text>
            </View>
          ))
        : null}
      {service.addOns.length > 0 ? (
        <View style={{ gap: space[2] }}>
          <Text role="label" tone="muted">
            {t("venue.addons")}
          </Text>
          {service.addOns.map((a) => (
            <View
              key={a.id}
              style={{ flexDirection: "row", justifyContent: "space-between", gap: space[4] }}
            >
              <Text role="body" style={{ flex: 1 }}>
                {pick(a.name, language)}
              </Text>
              <Text role="caption" tone="muted">
                {a.durationMinutes > 0 ? `+ ${formatDuration(a.durationMinutes, t)} · ` : ""}+{" "}
                {price(a.priceMinor, a.currency, language)}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
      {aftercare ? (
        <View style={{ gap: space[1] }}>
          <Text role="label" tone="muted">
            {t("venue.aftercare")}
          </Text>
          <Text role="body">{aftercare}</Text>
        </View>
      ) : null}
    </View>
  ) : null;
  const hasDetails =
    !!description || !!aftercare || service.addOns.length > 0 || service.variants.length > 1;
  if (!canChoose)
    return (
      <View style={{ marginHorizontal: -space[4] }}>
        <ListRow
          title={name}
          subtitle={[durationText(service.variants, t), ...extra].join(" · ")}
          trailing={
            <Text role="bodyStrong" numeric>
              {priceLabel}
            </Text>
          }
          onPress={hasDetails ? () => setOpen(!open) : undefined}
          accessibilityLabel={`${name}, ${priceLabel}`}
        />
        {open ? <View style={{ paddingHorizontal: space[4] }}>{details}</View> : null}
      </View>
    );
  return (
    <ServiceRow
      name={name}
      meta={[durationText(service.variants, t), ...extra].join(" · ")}
      price={priceLabel}
      selected={selected}
      addLabel={`${selected ? t("booking.services.remove") : t("booking.services.add")} ${name}`}
      onToggle={onToggle}
      onPress={hasDetails ? () => setOpen(!open) : onToggle}
    >
      {details}
    </ServiceRow>
  );
}
