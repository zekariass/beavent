import { problemMessage } from "@beavent/i18n";
import type { Schemas } from "@beavent/api-client";
import {
  ActionBar,
  Banner,
  Bleed,
  BottomSheet,
  CheckRow,
  OptionRow,
  Row,
  Rows,
  Screen,
  ScreenScroll,
  SelectField,
  Section,
  SwitchRow,
  Text,
  TextField,
  useApp,
  useToast,
} from "@beavent/native";
import { space } from "@beavent/ui";
import { Stack, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";

import { useVendorFormat } from "@/components/vendors/format";
import { allowed, Blocked, RemoteGate } from "@/components/vendors/states";
import { useRemote, useVendorWorkspace } from "@/hooks/use-vendor";

type Profile = Schemas["VendorProfile"];
type Category = Schemas["VendorCategory"];
type Location = Schemas["Location"];

interface Loaded {
  profile: Profile;
  categories: Category[];
  locations: Location[];
  packages: Schemas["VendorPackage"][];
}

/** Defaults offered for a business that has not saved its event-services settings yet (the vendor changes them here). */
const DEFAULTS = {
  eventsPerDay: "1",
  depositPercent: "30",
  freeCancelDays: "14",
  balanceDueDays: "1",
} as const;

/**
 * Event-services settings and packages (`vendor.manage`): the categories offered, the base location, events per day and
 * guest range, and the defaults of a quote (deposit, free-cancellation days, when the rest is due), as a row-based form
 * with one save. Under it, the packages: a row each, one to add.
 */
export default function ProfileScreen() {
  const { t, api } = useApp();
  const workspace = useVendorWorkspace();
  const orgId = workspace.state === "ready" ? workspace.orgId : null;
  const [remote, reload] = useRemote<Loaded>(
    useCallback(async () => {
      if (!orgId) return null;
      const [profile, categories, locations, packages] = await Promise.all([
        api.GET("/v1/orgs/{orgId}/vendor-profile", { params: { path: { orgId } } }),
        api.GET("/v1/public/vendor-categories"),
        api.GET("/v1/orgs/{orgId}/locations", { params: { path: { orgId } } }),
        api.GET("/v1/orgs/{orgId}/vendor-packages", { params: { path: { orgId } } }),
      ]);
      if (!profile.data) return { data: undefined, response: profile.response };
      if (!categories.data) return { data: undefined, response: categories.response };
      return {
        data: {
          profile: profile.data,
          categories: categories.data.items,
          locations: (locations.data?.items ?? []).filter((l) => l.status === "ACTIVE"),
          packages: packages.data?.items ?? [],
        },
        response: profile.response,
      };
    }, [api, orgId]),
  );
  const title = t("vendorConsole.profile.title");
  if (!allowed(workspace, "manage"))
    return <Blocked workspace={workspace} need="manage" title={title} />;
  return (
    <Screen edges={[]} scroll={false}>
      <Stack.Screen options={{ title }} />
      <RemoteGate remote={remote} reload={reload} rows={6}>
        {(loaded) => <ProfileForm orgId={workspace.orgId} loaded={loaded} onSaved={reload} />}
      </RemoteGate>
    </Screen>
  );
}

function ProfileForm({
  orgId,
  loaded,
  onSaved,
}: {
  orgId: string;
  loaded: Loaded;
  onSaved: () => void;
}) {
  const { t, api, language } = useApp();
  const router = useRouter();
  const toast = useToast();
  const f = useVendorFormat();
  const { profile, categories, locations, packages } = loaded;
  const [codes, setCodes] = useState<string[]>(profile.categories.map((c) => c.code));
  const [locationId, setLocationId] = useState<string | null>(
    profile.locationId ?? locations[0]?.id ?? null,
  );
  const [picking, setPicking] = useState(false);
  const [perDay, setPerDay] = useState(String(profile.eventsPerDay ?? DEFAULTS.eventsPerDay));
  const [minGuests, setMinGuests] = useState(profile.minGuests ? String(profile.minGuests) : "");
  const [maxGuests, setMaxGuests] = useState(profile.maxGuests ? String(profile.maxGuests) : "");
  const [deposit, setDeposit] = useState(String(profile.depositPercent ?? DEFAULTS.depositPercent));
  const [freeCancel, setFreeCancel] = useState(
    String(profile.freeCancelDays ?? DEFAULTS.freeCancelDays),
  );
  const [restDue, setRestDue] = useState(String(profile.balanceDueDays ?? DEFAULTS.balanceDueDays));
  const [active, setActive] = useState(profile.status !== "PAUSED");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const int = (v: string) => (/^\d+$/.test(v.trim()) ? Number(v) : null);
  const problems = {
    perDay: int(perDay) === null || int(perDay)! < 1 || int(perDay)! > 20,
    deposit: int(deposit) === null || int(deposit)! < 1 || int(deposit)! > 100,
    freeCancel: int(freeCancel) === null || int(freeCancel)! > 90,
    restDue: int(restDue) === null || int(restDue)! > 60,
    guests:
      (minGuests !== "" && int(minGuests) === null) ||
      (maxGuests !== "" && int(maxGuests) === null) ||
      (minGuests !== "" && maxGuests !== "" && Number(minGuests) > Number(maxGuests)),
  };
  const valid =
    codes.length >= 1 &&
    codes.length <= 6 &&
    !!locationId &&
    !Object.values(problems).some(Boolean) &&
    profile.capabilityEnabled;
  const location = locations.find((l) => l.id === locationId);

  async function save() {
    if (!locationId) return;
    setSaving(true);
    setError(null);
    try {
      const { data, error: problem } = await api.PUT("/v1/orgs/{orgId}/vendor-profile", {
        params: { path: { orgId } },
        body: {
          locationId,
          categories: codes,
          eventsPerDay: int(perDay)!,
          depositPercent: int(deposit)!,
          freeCancelDays: int(freeCancel)!,
          balanceDueDays: int(restDue)!,
          ...(minGuests ? { minGuests: Number(minGuests) } : {}),
          ...(maxGuests ? { maxGuests: Number(maxGuests) } : {}),
          status: active ? "ACTIVE" : "PAUSED",
        },
      });
      if (data) {
        toast.show(t("vendorConsole.profile.saved"));
        onSaved();
      } else
        setError(
          problemMessage(problem, t, { language, fallback: t("vendorConsole.profile.error") }),
        );
    } catch {
      setError(t("error.offline"));
    }
    setSaving(false);
  }

  return (
    <>
      <ScreenScroll top>
        {!profile.capabilityEnabled ? (
          <Banner tone="warning">{t("vendorConsole.profile.notEnabled")}</Banner>
        ) : !profile.configured ? (
          <Banner tone="info">{t("vendorConsole.profile.setup")}</Banner>
        ) : profile.marketplaceStatus !== "LISTED" ? (
          <Banner tone="info">{t("vendorConsole.profile.notListed")}</Banner>
        ) : null}

        <Section title={t("vendorConsole.profile.categories")}>
          <Rows>
            {categories.map((c) => (
              <Bleed key={c.id}>
                <CheckRow
                  title={f.named(c.name, c.code)}
                  checked={codes.includes(c.code)}
                  onPress={() =>
                    setCodes((now) =>
                      now.includes(c.code)
                        ? now.filter((x) => x !== c.code)
                        : now.length < 6
                          ? [...now, c.code]
                          : now,
                    )
                  }
                />
              </Bleed>
            ))}
          </Rows>
        </Section>

        <Section title={t("vendorConsole.profile.capacity")}>
          <View style={{ gap: space[4] }}>
            {locations.length > 1 ? (
              <SelectField
                label={t("vendorConsole.profile.location")}
                value={location?.name ?? null}
                onPress={() => setPicking(true)}
              />
            ) : null}
            <TextField
              label={t("vendorConsole.profile.perDay")}
              value={perDay}
              onChangeText={setPerDay}
              keyboardType="number-pad"
              error={problems.perDay ? t("vendorConsole.profile.perDayInvalid") : null}
            />
            <View style={{ flexDirection: "row", gap: space[3] }}>
              <View style={{ flex: 1 }}>
                <TextField
                  label={t("vendorConsole.profile.minGuests")}
                  value={minGuests}
                  onChangeText={setMinGuests}
                  keyboardType="number-pad"
                />
              </View>
              <View style={{ flex: 1 }}>
                <TextField
                  label={t("vendorConsole.profile.maxGuests")}
                  value={maxGuests}
                  onChangeText={setMaxGuests}
                  keyboardType="number-pad"
                />
              </View>
            </View>
            {problems.guests ? (
              <Text role="caption" tone="danger">
                {t("vendorConsole.profile.guestsInvalid")}
              </Text>
            ) : null}
          </View>
        </Section>

        <Section title={t("vendorConsole.profile.defaults")}>
          <View style={{ gap: space[4] }}>
            <TextField
              label={t("vendorConsole.profile.deposit")}
              helper={t("vendorConsole.profile.depositHelper")}
              value={deposit}
              onChangeText={setDeposit}
              keyboardType="number-pad"
              error={problems.deposit ? t("vendorConsole.profile.depositInvalid") : null}
            />
            <TextField
              label={t("vendorConsole.profile.freeCancel")}
              helper={t("vendorConsole.profile.freeCancelHelper")}
              value={freeCancel}
              onChangeText={setFreeCancel}
              keyboardType="number-pad"
              error={problems.freeCancel ? t("vendorConsole.profile.freeCancelInvalid") : null}
            />
            <TextField
              label={t("vendorConsole.profile.restDue")}
              helper={t("vendorConsole.profile.restDueHelper")}
              value={restDue}
              onChangeText={setRestDue}
              keyboardType="number-pad"
              error={problems.restDue ? t("vendorConsole.profile.restDueInvalid") : null}
            />
          </View>
        </Section>

        <Bleed>
          <SwitchRow
            title={t("vendorConsole.profile.taking")}
            subtitle={t("vendorConsole.profile.takingHint")}
            value={active}
            onValueChange={setActive}
          />
        </Bleed>

        <Section title={t("vendorConsole.packages.title")}>
          {profile.configured ? (
            <Rows>
              {packages.map((p) => (
                <Row
                  key={p.id}
                  title={f.named(p.name)}
                  subtitle={
                    p.status === "ARCHIVED"
                      ? t("vendorConsole.packages.archived")
                      : `${f.money(p.price)} ${t(p.pricing === "PER_GUEST" ? "vendorConsole.perGuest" : "vendorConsole.forEvent")}`
                  }
                  chevron
                  onPress={() => router.push(`/vendors/package/${p.id}`)}
                />
              ))}
              <Row
                title={t("vendorConsole.packages.add")}
                chevron
                onPress={() => router.push("/vendors/package/new")}
              />
            </Rows>
          ) : (
            <Text role="body" tone="muted">
              {t("vendorConsole.packages.saveFirst")}
            </Text>
          )}
        </Section>
        {error ? <Banner tone="danger">{error}</Banner> : null}
      </ScreenScroll>
      <ActionBar
        primary={{
          label: t("vendorConsole.save"),
          onPress: () => void save(),
          loading: saving,
          disabled: !valid || saving,
        }}
      />
      <BottomSheet
        visible={picking}
        onClose={() => setPicking(false)}
        title={t("vendorConsole.profile.location")}
        closeLabel={t("vendorConsole.close")}
      >
        {locations.map((l) => (
          <OptionRow
            key={l.id}
            title={l.name}
            selected={l.id === locationId}
            onPress={() => {
              setLocationId(l.id);
              setPicking(false);
            }}
          />
        ))}
      </BottomSheet>
    </>
  );
}
