import { problemMessage } from "@beavent/i18n";
import type { Schemas } from "@beavent/api-client";
import {
  ActionBar,
  Banner,
  Bleed,
  BottomSheet,
  Button,
  Chip,
  OptionRow,
  Rows,
  Screen,
  ScreenScroll,
  Section,
  Text,
  TextField,
  useApp,
  useToast,
} from "@beavent/native";
import { space } from "@beavent/ui";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";

import { useVendorFormat } from "@/components/vendors/format";
import { allowed, Blocked, RemoteGate } from "@/components/vendors/states";
import { useRemote, useVendorWorkspace } from "@/hooks/use-vendor";
import { birrText, minorOrZero } from "@/lib/money";

type Pkg = Schemas["VendorPackage"];
type Input = Schemas["VendorPackageInput"];

interface Loaded {
  packages: Pkg[];
  categories: Schemas["VendorCategory"][];
}

/**
 * One package ("Classic buffet, Br 650 a guest"): a category, a name and a description in each language, per guest or one
 * price, the price (all in), the guest range and the hours when it is timed. An existing package can be taken off the
 * vendor's page (archived); quotes already sent keep what they said.
 */
export default function PackageScreen() {
  const { packageId } = useLocalSearchParams<{ packageId: string }>();
  const { t, api } = useApp();
  const workspace = useVendorWorkspace();
  const orgId = workspace.state === "ready" ? workspace.orgId : null;
  const [remote, reload] = useRemote<Loaded>(
    useCallback(async () => {
      if (!orgId) return null;
      const [packages, profile] = await Promise.all([
        api.GET("/v1/orgs/{orgId}/vendor-packages", { params: { path: { orgId } } }),
        api.GET("/v1/orgs/{orgId}/vendor-profile", { params: { path: { orgId } } }),
      ]);
      if (!packages.data) return { data: undefined, response: packages.response };
      if (!profile.data) return { data: undefined, response: profile.response };
      return {
        data: { packages: packages.data.items, categories: profile.data.categories },
        response: packages.response,
      };
    }, [api, orgId]),
  );
  const title = t(
    packageId === "new" ? "vendorConsole.packages.addTitle" : "vendorConsole.packages.editTitle",
  );
  if (!allowed(workspace, "manage"))
    return <Blocked workspace={workspace} need="manage" title={title} />;
  return (
    <Screen edges={[]} scroll={false}>
      <Stack.Screen options={{ title }} />
      <RemoteGate remote={remote} reload={reload}>
        {(loaded) => (
          <PackageForm
            orgId={workspace.orgId}
            categories={loaded.categories}
            existing={
              packageId === "new" ? undefined : loaded.packages.find((p) => p.id === packageId)
            }
          />
        )}
      </RemoteGate>
    </Screen>
  );
}

function PackageForm({
  orgId,
  categories,
  existing,
}: {
  orgId: string;
  categories: Schemas["VendorCategory"][];
  existing: Pkg | undefined;
}) {
  const { t, api, language } = useApp();
  const router = useRouter();
  const toast = useToast();
  const f = useVendorFormat();
  const [category, setCategory] = useState(existing?.categoryCode ?? categories[0]?.code ?? "");
  const [nameEn, setNameEn] = useState(existing?.name.en ?? "");
  const [nameAm, setNameAm] = useState(existing?.name.am ?? "");
  const [descEn, setDescEn] = useState(existing?.description?.en ?? "");
  const [descAm, setDescAm] = useState(existing?.description?.am ?? "");
  const [pricing, setPricing] = useState<Pkg["pricing"]>(existing?.pricing ?? "PER_GUEST");
  const [price, setPrice] = useState(existing ? birrText(existing.price.amountMinor) : "");
  const [minGuests, setMinGuests] = useState(existing?.minGuests ? String(existing.minGuests) : "");
  const [maxGuests, setMaxGuests] = useState(existing?.maxGuests ? String(existing.maxGuests) : "");
  const [hours, setHours] = useState(existing?.hours ? String(existing.hours) : "");
  const [saving, setSaving] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const text = (en: string, am: string): Record<string, string> => ({
    ...(en.trim() ? { en: en.trim() } : {}),
    ...(am.trim() ? { am: am.trim() } : {}),
  });
  const whole = (v: string) =>
    v.trim() === "" ? undefined : /^\d+$/.test(v.trim()) ? Number(v) : NaN;
  const min = whole(minGuests);
  const max = whole(maxGuests);
  const hrs = whole(hours);
  const rangeBad =
    Number.isNaN(min) ||
    Number.isNaN(max) ||
    Number.isNaN(hrs) ||
    (min !== undefined && max !== undefined && min > max) ||
    (hrs !== undefined && (hrs < 1 || hrs > 48));
  const valid =
    !!category &&
    (nameEn.trim() !== "" || nameAm.trim() !== "") &&
    minorOrZero(price) > 0 &&
    !rangeBad;

  async function save() {
    setSaving(true);
    setError(null);
    const body: Input = {
      categoryCode: category,
      name: text(nameEn, nameAm),
      ...(descEn.trim() || descAm.trim() ? { description: text(descEn, descAm) } : {}),
      pricing,
      priceMinor: minorOrZero(price),
      ...(min ? { minGuests: min } : {}),
      ...(max ? { maxGuests: max } : {}),
      ...(hrs ? { hours: hrs } : {}),
    };
    try {
      const { data, error: problem } = existing
        ? await api.PUT("/v1/orgs/{orgId}/vendor-packages/{packageId}", {
            params: { path: { orgId, packageId: existing.id } },
            body,
          })
        : await api.POST("/v1/orgs/{orgId}/vendor-packages", { params: { path: { orgId } }, body });
      if (data) {
        toast.show(t("vendorConsole.packages.saved"));
        router.back();
      } else
        setError(
          problemMessage(problem, t, { language, fallback: t("vendorConsole.packages.error") }),
        );
    } catch {
      setError(t("error.offline"));
    }
    setSaving(false);
  }

  async function archive() {
    if (!existing) return;
    setSaving(true);
    setError(null);
    try {
      const { response, error: problem } = await api.DELETE(
        "/v1/orgs/{orgId}/vendor-packages/{packageId}",
        {
          params: { path: { orgId, packageId: existing.id } },
        },
      );
      if (response.ok) {
        setArchiving(false);
        toast.show(t("vendorConsole.packages.archivedDone"));
        router.back();
      } else
        setError(
          problemMessage(problem, t, { language, fallback: t("vendorConsole.packages.error") }),
        );
    } catch {
      setError(t("error.offline"));
    }
    setSaving(false);
  }

  return (
    <>
      <ScreenScroll top>
        <Section title={t("vendorConsole.packages.category")}>
          <Rows>
            {categories.map((c) => (
              <Bleed key={c.id}>
                <OptionRow
                  title={f.named(c.name, c.code)}
                  selected={category === c.code}
                  onPress={() => setCategory(c.code)}
                />
              </Bleed>
            ))}
          </Rows>
        </Section>
        <TextField
          label={t("vendorConsole.packages.nameEn")}
          value={nameEn}
          onChangeText={setNameEn}
          maxLength={120}
        />
        <TextField
          label={t("vendorConsole.packages.nameAm")}
          value={nameAm}
          onChangeText={setNameAm}
          maxLength={120}
        />
        <TextField
          label={t("vendorConsole.packages.descEn")}
          value={descEn}
          onChangeText={setDescEn}
          maxLength={500}
          multiline
        />
        <TextField
          label={t("vendorConsole.packages.descAm")}
          value={descAm}
          onChangeText={setDescAm}
          maxLength={500}
          multiline
        />
        <View style={{ gap: space[2] }}>
          <Text role="label">{t("vendorConsole.quote.pricing")}</Text>
          <View style={{ flexDirection: "row", gap: space[2], flexWrap: "wrap" }}>
            {(["PER_GUEST", "FIXED"] as const).map((p) => (
              <Chip
                key={p}
                label={t(`vendorConsole.pricing.${p}`)}
                selected={pricing === p}
                onPress={() => setPricing(p)}
              />
            ))}
          </View>
        </View>
        <TextField
          label={t(
            pricing === "PER_GUEST"
              ? "vendorConsole.quote.priceGuest"
              : "vendorConsole.quote.priceEvent",
          )}
          helper={t("vendorConsole.packages.priceHelper")}
          value={price}
          onChangeText={setPrice}
          keyboardType="decimal-pad"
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
        <TextField
          label={t("vendorConsole.packages.hours")}
          helper={t("vendorConsole.packages.hoursHelper")}
          value={hours}
          onChangeText={setHours}
          keyboardType="number-pad"
        />
        {rangeBad ? (
          <Banner tone="warning">{t("vendorConsole.packages.rangeInvalid")}</Banner>
        ) : null}
        {error ? <Banner tone="danger">{error}</Banner> : null}
        {existing && existing.status === "ACTIVE" ? (
          <View style={{ alignItems: "flex-start" }}>
            <Button
              flush
              variant="destructiveTertiary"
              label={t("vendorConsole.packages.archive")}
              onPress={() => setArchiving(true)}
            />
          </View>
        ) : null}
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
        visible={archiving}
        onClose={() => setArchiving(false)}
        title={t("vendorConsole.packages.archiveTitle")}
        closeLabel={t("vendorConsole.close")}
        footer={
          <Button
            block
            variant="destructive"
            loading={saving}
            label={t("vendorConsole.packages.archive")}
            onPress={() => void archive()}
          />
        }
      >
        <Text role="body">{t("vendorConsole.packages.archiveBody")}</Text>
      </BottomSheet>
    </>
  );
}
