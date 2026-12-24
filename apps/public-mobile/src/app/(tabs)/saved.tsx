import {
  Banner,
  Button,
  Divider,
  EmptyState,
  Screen,
  ScopeTabs,
  ScreenTitle,
  Section,
  SkeletonRows,
  useApp,
} from "@beavent/native";
import { space } from "@beavent/ui";
import type { SearchItem } from "@beavent/venue";
import { useRouter } from "expo-router";
import { Fragment, useMemo } from "react";
import { View } from "react-native";

import { EventResultRow } from "../../components/marketplace/event-result-row";
import { VenueResultRow } from "../../components/marketplace/venue-result-row";
import { InlineSignIn } from "@/components/account/inline-sign-in";
import { useEventSaving, useSavedList, type SavedList } from "../../hooks/use-saved-events";
import { useSaved } from "../../hooks/use-saved";
import { useScope } from "../../hooks/use-scope";
import { splitSavedEvents } from "../../saved/events";
import { momentText } from "../../wallet/format.ts";

/**
 * Saved (C-3): Beauty shows the places the person saved, Events the events (soonest first, the ones that are over in a
 * "Past" group at the end). Newest save first for places. The heart takes one off; the row stays, with Undo, until the
 * tab is left. Signed out: why to sign in, and the sign-in.
 */
export default function SavedScreen() {
  const { t, signedIn, display } = useApp();
  const router = useRouter();
  const [scope, setScope] = useScope();
  const { load, retry } = useSavedList();
  const events = scope === "events";

  const explore = () => router.push("/");
  const exploreLink = (
    <Button flush variant="tertiary" label={t("saved.explore")} onPress={explore} />
  );

  return (
    <Screen inTabs>
      <ScreenTitle>{t("saved.title")}</ScreenTitle>
      <ScopeTabs
        label={t("explore.scope.label")}
        value={scope}
        onChange={setScope}
        tabs={[
          { value: "beauty", label: t("explore.scope.beauty") },
          { value: "events", label: t("explore.scope.events") },
        ]}
      />
      {signedIn === null ? (
        <SkeletonRows />
      ) : !signedIn ? (
        <View style={{ gap: space[4] }}>
          <InlineSignIn
            title={t(events ? "saved.ev.signedOut.title" : "saved.signedOut.title")}
            body={t(events ? "saved.ev.signedOut.body" : "saved.signedOut.body")}
          />
          {exploreLink}
        </View>
      ) : load.status === "loading" ? (
        <SkeletonRows count={4} />
      ) : load.status === "error" ? (
        <EmptyState
          title={t("saved.error")}
          action={{ label: t("action.retry"), onPress: retry }}
        />
      ) : (
        <>
          {load.stale ? (
            <Banner tone="warning">
              {[
                t(load.stale === "offline" ? "saved.offline" : "saved.stale"),
                t("saved.lastUpdated", { time: momentText(load.at, display) }),
              ].join(" ")}
            </Banner>
          ) : null}
          {events ? (
            <SavedEvents
              list={load.list}
              at={load.at}
              frozen={load.stale !== null}
              onExplore={explore}
            />
          ) : (
            <SavedPlaces list={load.list} onExplore={explore} />
          )}
        </>
      )}
      {signedIn ? (
        <View style={{ gap: space[2] }}>
          <Divider inset={0} />
          <Button
            flush
            variant="tertiary"
            label={t("following.title")}
            onPress={() => router.push("/following")}
          />
        </View>
      ) : null}
    </Screen>
  );
}

function SavedPlaces({ list, onExplore }: { list: SavedList; onExplore: () => void }) {
  const { t } = useApp();
  const router = useRouter();
  const saved = useSaved();
  if (list.places.length === 0)
    return (
      <EmptyState
        title={t("saved.empty.title")}
        body={t("saved.empty.body")}
        action={{ label: t("saved.explore"), onPress: onExplore }}
      />
    );
  return (
    <View>
      {list.places.map(({ place }) => (
        <VenueResultRow
          key={place.id}
          item={{ ...place, menu: [] }}
          onOpen={() => router.push(`/b/${place.businessSlug}/${place.locationSlug}`)}
          onBook={() => undefined}
          heart={{
            saved: saved.isSaved(place.locationId),
            onToggle: () => saved.toggle(place.locationId),
          }}
        />
      ))}
    </View>
  );
}

/** `frozen`: the list on screen is an old one (no connection), so saving and removing wait. */
function SavedEvents({
  list,
  at,
  frozen,
  onExplore,
}: {
  list: SavedList;
  /** When the list was loaded: what is "past" is judged from then. */
  at: number;
  frozen: boolean;
  onExplore: () => void;
}) {
  const { t } = useApp();
  const router = useRouter();
  const saving = useEventSaving();
  const { upcoming, past } = useMemo(() => splitSavedEvents(list.events, at), [list.events, at]);

  if (list.events.length === 0)
    return (
      <EmptyState
        title={t("saved.ev.empty.title")}
        body={t("saved.ev.empty.body")}
        action={{ label: t("saved.explore"), onPress: onExplore }}
      />
    );

  const rows = (entries: typeof upcoming, isPast: boolean) => (
    <View>
      {entries.map(({ event }, index) => (
        <Fragment key={event.id}>
          {index > 0 ? <Divider inset={0} /> : null}
          <EventResultRow
            item={event}
            past={isPast}
            removed={saving.removed.has(event.eventId ?? "")}
            onOpen={() => open(router, event)}
            heart={{
              saved: !saving.removed.has(event.eventId ?? ""),
              onToggle: () => event.eventId && !frozen && saving.toggle(event.eventId),
            }}
          />
        </Fragment>
      ))}
    </View>
  );

  return (
    <>
      {saving.failed ? <Banner tone="danger">{t("error.generic")}</Banner> : null}
      {upcoming.length > 0 ? rows(upcoming, false) : null}
      {past.length > 0 ? <Section title={t("saved.ev.past")}>{rows(past, true)}</Section> : null}
    </>
  );
}

const open = (router: ReturnType<typeof useRouter>, event: SearchItem) =>
  router.push(`/e/${event.businessSlug}/${event.eventSlug ?? ""}`);
