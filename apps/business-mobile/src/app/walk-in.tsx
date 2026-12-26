import { formatDuration, parsePhone } from "@beavent/i18n";
import {
  Banner,
  BottomSheet,
  Divider,
  IconButton,
  OptionRow,
  Screen,
  ScreenScroll,
  SkeletonRows,
  SwitchRow,
  Text,
  TextField,
  useApp,
  ActionBar,
  SelectField,
} from "@beavent/native";
import { pick, todayIn } from "@beavent/venue";
import { Stack, useRouter } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { View } from "react-native";

import { useRange } from "@/components/visit";
import { PlaceChips } from "@/components/place-chips";
import { useWorkspace } from "@/hooks/use-workspace";

interface Option {
  variantId: string;
  label: string;
  durationMinutes: number;
  staffIds: string[];
}

/** Five-minute steps: a walk-in starts at the next one. */
const nextStart = (now: number) => new Date(Math.ceil(now / 300_000) * 300_000).toISOString();

/**
 * Walk-in (B-1): someone is here now. Choose who serves them and what, name them (phone optional), book. A busy
 * person shows "Book anyway"; the customer gets a text message only when asked.
 */
export default function WalkInScreen() {
  const { api, t, language } = useApp();
  const router = useRouter();
  const workspace = useWorkspace();
  const [staff, setStaff] = useState<{ id: string; name: string }[] | null>(null);
  const [options, setOptions] = useState<Option[]>([]);
  const [staffId, setStaffId] = useState<string | null>(null);
  const [variantId, setVariantId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [notify, setNotify] = useState(false);
  const [busy, setBusy] = useState(false);
  const [taken, setTaken] = useState<false | "busy" | "outside">(false);
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState<"person" | "service" | null>(null);
  const [start] = useState(() => nextStart(Date.now()));

  useEffect(() => {
    if (workspace.state !== "ready") return;
    let cancelled = false;
    void (async () => {
      const [calendar, menu] = await Promise.all([
        api.GET("/v1/orgs/{orgId}/calendar", {
          params: {
            path: { orgId: workspace.orgId },
            query: {
              locationId: workspace.location.id,
              from: todayIn(workspace.location.timezone),
            },
          },
        }),
        api.GET("/v1/orgs/{orgId}/services", {
          params: {
            path: { orgId: workspace.orgId },
            query: { locationId: workspace.location.id, status: "ACTIVE", limit: 100 },
          },
        }),
      ]);
      if (cancelled) return;
      const people = (calendar.data?.staff ?? []).map((s) => ({ id: s.staffId, name: s.name }));
      setStaff(people);
      setStaffId(people[0]?.id ?? null);
      setOptions(
        (menu.data?.items ?? []).flatMap((s) =>
          s.variants.map((v) => ({
            variantId: v.id!,
            label: [pick(s.name, language), v.name ? pick(v.name, language) : ""]
              .filter(Boolean)
              .join(" · "),
            durationMinutes: v.durationMinutes,
            staffIds: s.staffIds,
          })),
        ),
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [api, workspace, language]);

  const forPerson = useMemo(
    () => options.filter((o) => staffId && o.staffIds.includes(staffId)),
    [options, staffId],
  );
  const chosenVariant =
    variantId && forPerson.some((o) => o.variantId === variantId)
      ? variantId
      : forPerson[0]?.variantId;
  const zone = workspace.state === "ready" ? workspace.location.timezone : "Africa/Addis_Ababa";

  async function book(anyway: boolean) {
    if (workspace.state !== "ready" || !staffId || !chosenVariant) return;
    setBusy(true);
    setError(null);
    const typed = phone.trim() ? parsePhone(phone) : null;
    if (typed && !typed.ok) {
      setError(t("phone.invalid"));
      setBusy(false);
      return;
    }
    const e164 = typed?.ok ? typed.e164 : undefined;
    const { data, error: problem } = await api.POST("/v1/orgs/{orgId}/appointments", {
      params: { path: { orgId: workspace.orgId } },
      body: {
        locationId: workspace.location.id,
        start,
        items: [{ variantId: chosenVariant, staffId }],
        customer: { name: name.trim(), ...(e164 ? { phone: e164 } : {}) },
        source: "WALK_IN",
        notifyCustomer: notify,
        bookAnyway: anyway,
      },
    });
    setBusy(false);
    if (data) router.back();
    else if (problem && "code" in problem && problem.code === "SLOT_TAKEN")
      setTaken(
        "reason" in problem && problem.reason === "OUTSIDE_WORKING_HOURS" ? "outside" : "busy",
      );
    else setError(t("booking.error"));
  }

  const chosenOption = forPerson.find((o) => o.variantId === chosenVariant);
  const chosenStaff = staff?.find((s) => s.id === staffId);
  const time = useRange(zone)(start);
  const primary = taken
    ? { label: t("portal.calendar.bookAnyway"), onPress: () => void book(true) }
    : {
        label: t("portal.calendar.book"),
        onPress: () => void book(false),
        disabled: !name.trim() || !chosenVariant,
      };

  return (
    <Screen edges={[]} scroll={false}>
      <Stack.Screen
        options={{
          title: t("mobile.walkIn.title"),
          headerBackVisible: false,
          headerRight: () => (
            <IconButton icon="close" label={t("booking.close")} onPress={() => router.back()} />
          ),
        }}
      />
      <ScreenScroll top>
        <PlaceChips workspace={workspace} />
        {staff == null ? (
          <SkeletonRows count={4} />
        ) : (
          <>
            <SelectField
              label={t("portal.calendar.person")}
              value={chosenStaff?.name ?? null}
              onPress={() => setPicking("person")}
            />
            <SelectField
              label={t("portal.calendar.service")}
              value={
                chosenOption
                  ? `${chosenOption.label} · ${formatDuration(chosenOption.durationMinutes, t)}`
                  : null
              }
              onPress={() => setPicking("service")}
            />
            <TextField
              label={t("portal.calendar.customerName")}
              value={name}
              onChangeText={setName}
              autoComplete="name"
            />
            <TextField
              label={t("portal.calendar.customerPhone")}
              prefix="+251"
              value={phone}
              onChangeText={setPhone}
              keyboardType="phone-pad"
              autoComplete="tel"
            />
            <View>
              <SwitchRow
                title={t("portal.calendar.notify")}
                value={notify}
                onValueChange={setNotify}
              />
              <Divider inset={0} />
            </View>
            <Text role="bodyStrong" numeric>
              {t("mobile.walkIn.starts", {
                time: [time.primary, time.secondary].filter(Boolean).join(" · "),
              })}
            </Text>
            {error ? <Banner tone="danger">{error}</Banner> : null}
            {taken ? (
              <Banner tone="warning" icon="timer">
                {t(
                  taken === "outside"
                    ? "problem.reason.OUTSIDE_WORKING_HOURS"
                    : "portal.calendar.busy",
                )}
              </Banner>
            ) : null}
          </>
        )}
      </ScreenScroll>
      {staff != null ? <ActionBar primary={{ ...primary, loading: busy }} /> : null}
      <BottomSheet
        visible={picking === "person"}
        onClose={() => setPicking(null)}
        title={t("portal.calendar.person")}
        closeLabel={t("booking.close")}
      >
        {(staff ?? []).map((s) => (
          <OptionRow
            key={s.id}
            title={s.name}
            selected={staffId === s.id}
            onPress={() => {
              setStaffId(s.id);
              setTaken(false);
              setPicking(null);
            }}
          />
        ))}
      </BottomSheet>
      <BottomSheet
        visible={picking === "service"}
        onClose={() => setPicking(null)}
        title={t("portal.calendar.service")}
        closeLabel={t("booking.close")}
      >
        {forPerson.map((o) => (
          <OptionRow
            key={o.variantId}
            title={o.label}
            subtitle={formatDuration(o.durationMinutes, t)}
            selected={chosenVariant === o.variantId}
            onPress={() => {
              setVariantId(o.variantId);
              setTaken(false);
              setPicking(null);
            }}
          />
        ))}
      </BottomSheet>
    </Screen>
  );
}
