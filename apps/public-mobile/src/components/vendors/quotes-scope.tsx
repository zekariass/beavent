import { formatDualDate } from "@beavent/calendar";
import {
  Banner,
  Button,
  EmptyState,
  Icon,
  SkeletonRows,
  StatusLabel,
  Text,
  useApp,
} from "@beavent/native";
import { layout, space } from "@beavent/ui";
import { useRouter } from "expo-router";
import { Pressable, View } from "react-native";

import { InsetDivider } from "@/components/vendors/lines";
import { PlaceImage } from "@/components/marketplace/place-image";
import type { Quotes } from "@/vendors/use-quotes";
import {
  ANSWER_TONE,
  dualDay,
  money,
  shortDay,
  type AnswerRow,
  type QuoteGroup,
  type QuoteRequest,
} from "@/vendors/model";

const THUMB = 48;

/**
 * Quotes (V-05, the second scope of Bookings): the requests still being decided, each with its title ("Wedding · Sat 16
 * Jan"), how many guests and where, and a row for every vendor asked with what it answered. Quotes show their all-in
 * price and deposit; a request with two or more quotes has "Compare" under it. Earlier requests are plain rows below.
 */
export function QuotesScope({ quotes, onRetry }: { quotes: Quotes; onRetry: () => void }) {
  const { t } = useApp();
  const router = useRouter();
  if (quotes.status === "loading") return <SkeletonRows />;
  if (quotes.status === "error")
    return (
      <View style={{ gap: space[3] }}>
        <Banner
          tone={quotes.offline ? "warning" : "danger"}
          icon={quotes.offline ? "wifiOff" : undefined}
        >
          {quotes.offline ? t("error.offline") : t("eventServices.quotes.error")}
        </Banner>
        <Button variant="secondary" label={t("action.retry")} onPress={onRetry} />
      </View>
    );
  if (quotes.groups.length === 0 && quotes.earlier.length === 0)
    return (
      <EmptyState
        title={t("eventServices.quotes.empty.title")}
        body={t("eventServices.quotes.empty.body")}
        action={{
          label: t("eventServices.quotes.empty.action"),
          variant: "primary",
          onPress: () => router.push("/vendors"),
        }}
      />
    );
  return (
    <>
      {quotes.groups.map((group) => (
        <Group key={group.request.id} group={group} />
      ))}
      {quotes.earlier.length > 0 ? (
        <View style={{ gap: space[1] }}>
          <Text role="title2" accessibilityRole="header">
            {t("eventServices.quotes.earlier")}
          </Text>
          <View style={{ marginHorizontal: -layout.gutter }}>
            {quotes.earlier.map((request, k) => (
              <View key={request.id}>
                {k > 0 && <InsetDivider />}
                <EarlierRow request={request} />
              </View>
            ))}
          </View>
        </View>
      ) : null}
    </>
  );
}

function Group({ group }: { group: QuoteGroup }) {
  const { t, language } = useApp();
  const router = useRouter();
  const { request, rows, quotes } = group;
  const open = (quoteId?: string) =>
    router.push({
      pathname: "/quote-request/[id]",
      params: { id: request.id, ...(quoteId ? { quote: quoteId } : {}) },
    });
  return (
    <View style={{ gap: space[1] }}>
      <Text role="title2" accessibilityRole="header">
        {t("eventServices.quotes.groupTitle", {
          type: t(`eventType.${request.eventType}`),
          date: shortDay(request.eventOn, language),
        })}
      </Text>
      <Text role="label" tone="muted">
        {[
          dualDay(request.eventOn, language, { weekday: true, year: false }).secondary,
          t("eventServices.quotes.groupSub", { guests: request.guests, place: request.place }),
        ].join(" \u00B7 ")}
      </Text>
      <View style={{ marginHorizontal: -layout.gutter, marginTop: space[2] }}>
        {rows.map((row, k) => (
          <View key={row.vendor.leadId}>
            {k > 0 && <InsetDivider />}
            <VendorRow row={row} request={request} onPress={() => open(row.vendor.quote?.id)} />
          </View>
        ))}
        <InsetDivider />
      </View>
      {quotes >= 2 ? (
        <View style={{ marginTop: space[3] }}>
          <Button
            block
            variant="secondary"
            label={t("eventServices.quotes.compare", { count: quotes })}
            onPress={() => open()}
          />
        </View>
      ) : null}
    </View>
  );
}

function VendorRow({
  row,
  request,
  onPress,
}: {
  row: AnswerRow;
  request: QuoteRequest;
  onPress: () => void;
}) {
  const { t, language, display } = useApp();
  const { vendor, state } = row;
  const quote = vendor.quote;
  const sub =
    state === "new" || state === "accepted"
      ? quote
        ? t("eventServices.quotes.rowSub", {
            total: money(quote.total, language),
            deposit: money(quote.deposit, language),
          })
        : undefined
      : state === "waiting"
        ? t("eventServices.quotes.asked", {
            date: formatDualDate(
              request.createdAt,
              { ...display, timeZone: request.timezone },
              { weekday: true, year: false },
            ).primary,
          })
        : undefined;
  const label = t(`eventServices.state.${state}`);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={[vendor.vendorName, sub, label].filter(Boolean).join(", ")}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: space[3],
        paddingVertical: space[3],
        paddingHorizontal: layout.gutter,
        minHeight: layout.rowMinHeight,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <PlaceImage uri={vendor.logoUrl} name={vendor.vendorName} width={THUMB} height={THUMB} />
      <View style={{ flex: 1, gap: space[1] }}>
        <Text role="body" lines={2}>
          {vendor.vendorName}
        </Text>
        {sub ? (
          <Text role="bodySmall" tone="muted">
            {sub}
          </Text>
        ) : null}
      </View>
      <StatusLabel tone={ANSWER_TONE[state]} label={label} />
      <Icon name="chevron" size="sm" tone="textMuted" />
    </Pressable>
  );
}

function EarlierRow({ request }: { request: QuoteRequest }) {
  const { t, language } = useApp();
  const router = useRouter();
  const title = t("eventServices.quotes.groupTitle", {
    type: t(`eventType.${request.eventType}`),
    date: shortDay(request.eventOn, language),
  });
  const status = t(`eventServices.request.${request.status}`);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`${title}, ${status}`}
      onPress={() =>
        request.booking
          ? router.push({ pathname: "/vendor-booking/[id]", params: { id: request.booking.id } })
          : router.push({ pathname: "/quote-request/[id]", params: { id: request.id } })
      }
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: space[3],
        paddingVertical: space[3],
        paddingHorizontal: layout.gutter,
        minHeight: layout.rowMinHeight,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <View style={{ flex: 1, gap: space[1] }}>
        <Text role="body">{title}</Text>
        <Text role="bodySmall" tone="muted">
          {[
            dualDay(request.eventOn, language, { weekday: true, year: false }).secondary,
            status,
          ].join(" \u00B7 ")}
        </Text>
      </View>
      <Icon name="chevron" size="sm" tone="textMuted" />
    </Pressable>
  );
}
