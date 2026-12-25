import { problemMessage } from "@beavent/i18n";
import type { Schemas } from "@beavent/api-client";
import {
  Banner,
  BottomSheet,
  Button,
  IconButton,
  Row,
  Rows,
  Screen,
  Section,
  Text,
  TextField,
  useApp,
  useToast,
} from "@beavent/native";
import { radius, space, type ColorToken } from "@beavent/ui";
import { Stack, useRouter } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { View } from "react-native";

import { useVendorFormat } from "@/components/vendors/format";
import { DAY_FILL, MonthGrid } from "@/components/vendors/month-grid";
import { allowed, Blocked, RemoteGate } from "@/components/vendors/states";
import { useRemote, useVendorWorkspace } from "@/hooks/use-vendor";
import { DEFAULT_ZONE } from "@/lib/when";
import {
  monthGrid,
  monthOf,
  monthTitle,
  shiftMonth,
  todayIn,
  type GridCell,
} from "@/logic/vendors";

type Availability = Schemas["VendorAvailability"];
type Profile = Schemas["VendorProfile"];

/**
 * Availability (Figma V-10): the month as a grid with booked, fully booked and closed days and a key under it; the
 * month's name in both calendars. Anyone with `vendor.quotes` sees it; with `vendor.manage` a day opens a sheet to close
 * it (with a note) or open it again, and "Events you can do on one day" can be changed.
 */
export default function AvailabilityScreen() {
  const { t, display } = useApp();
  const workspace = useVendorWorkspace();
  const zone = DEFAULT_ZONE;
  const [month, setMonth] = useState(() => monthOf(todayIn(zone)));
  const title = t("vendorConsole.availability.title");
  if (!allowed(workspace, "quotes"))
    return <Blocked workspace={workspace} need="quotes" title={title} />;
  const name = monthTitle(month, display);
  return (
    <Screen edges={[]}>
      <Stack.Screen options={{ title }} />
      <View style={{ flexDirection: "row", alignItems: "center", gap: space[2] }}>
        <View
          style={{ flex: 1 }}
          accessible
          accessibilityRole="header"
          accessibilityLabel={`${name.primary}, ${name.secondary}`}
        >
          <Text role="title2">{`${name.primary} \u00B7 ${name.secondary}`}</Text>
        </View>
        <IconButton
          icon="chevronBack"
          label={t("vendorConsole.availability.prev")}
          onPress={() => setMonth(shiftMonth(month, -1))}
        />
        <IconButton
          icon="chevron"
          label={t("vendorConsole.availability.next")}
          onPress={() => setMonth(shiftMonth(month, 1))}
        />
      </View>
      <Loader
        key={month}
        orgId={workspace.orgId}
        month={month}
        canManage={workspace.rights.manage}
        zone={zone}
      />
    </Screen>
  );
}

/** One month's load: it starts afresh (skeleton) whenever the month changes. */
function Loader({
  orgId,
  month,
  canManage,
  zone,
}: {
  orgId: string;
  month: string;
  canManage: boolean;
  zone: string;
}) {
  const { api } = useApp();
  const [remote, reload, set] = useRemote<Availability>(
    useCallback(
      () =>
        api.GET("/v1/orgs/{orgId}/vendor-availability", {
          params: { path: { orgId }, query: { month } },
        }),
      [api, orgId, month],
    ),
  );
  return (
    <RemoteGate remote={remote} reload={reload} rows={6}>
      {(data) => (
        <Month
          orgId={orgId}
          canManage={canManage}
          data={data}
          zone={zone}
          onChanged={reload}
          onCapacity={(eventsPerDay) => set({ ...data, eventsPerDay })}
        />
      )}
    </RemoteGate>
  );
}

function Month({
  orgId,
  canManage,
  data,
  zone,
  onChanged,
  onCapacity,
}: {
  orgId: string;
  canManage: boolean;
  data: Availability;
  zone: string;
  onChanged: () => void;
  onCapacity: (eventsPerDay: number) => void;
}) {
  const { t, api, language } = useApp();
  const router = useRouter();
  const toast = useToast();
  const f = useVendorFormat();
  const today = todayIn(zone);
  const weeks = useMemo(() => monthGrid(data.month, data.days, today), [data, today]);
  const cells = weeks.flat().filter((c): c is GridCell => c !== null);
  const bookedDays = cells.filter((c) => c.kind === "booked").length;
  const fullDays = cells.filter((c) => c.kind === "full").length;
  const closedDays = cells.filter((c) => c.kind === "closed").length;
  const [day, setDay] = useState<GridCell | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [capacity, setCapacity] = useState(String(data.eventsPerDay));
  const [saving, setSaving] = useState(false);
  const [capacityError, setCapacityError] = useState<string | null>(null);
  const perDay = Number(capacity);
  const validCapacity = Number.isInteger(perDay) && perDay >= 1 && perDay <= 20;

  async function toggle(cell: GridCell) {
    setBusy(true);
    setError(null);
    try {
      const call =
        cell.kind === "closed"
          ? await api.DELETE("/v1/orgs/{orgId}/vendor-availability/closed-days/{date}", {
              params: { path: { orgId, date: cell.date } },
            })
          : await api.PUT("/v1/orgs/{orgId}/vendor-availability/closed-days/{date}", {
              params: { path: { orgId, date: cell.date } },
              body: note.trim() ? { note: note.trim() } : {},
            });
      if (call.response.ok) {
        setDay(null);
        setNote("");
        toast.show(
          t(
            cell.kind === "closed"
              ? "vendorConsole.availability.opened"
              : "vendorConsole.availability.closedDone",
          ),
        );
        onChanged();
      } else
        setError(
          problemMessage(call.error, t, {
            language,
            fallback: t("vendorConsole.availability.error"),
          }),
        );
    } catch {
      setError(t("error.offline"));
    }
    setBusy(false);
  }

  async function saveCapacity() {
    setSaving(true);
    setCapacityError(null);
    try {
      // The settings are saved as a whole (PUT): the capacity changes, the rest stays as the vendor set it.
      const current = await api.GET("/v1/orgs/{orgId}/vendor-profile", {
        params: { path: { orgId } },
      });
      const p: Profile | undefined = current.data;
      if (!p || !p.configured || !p.locationId) {
        setCapacityError(t("vendorConsole.availability.setupFirst"));
      } else {
        const { data: saved, error: problem } = await api.PUT("/v1/orgs/{orgId}/vendor-profile", {
          params: { path: { orgId } },
          body: {
            locationId: p.locationId,
            categories: p.categories.map((c) => c.code),
            eventsPerDay: perDay,
            depositPercent: p.depositPercent ?? 30,
            freeCancelDays: p.freeCancelDays ?? 14,
            balanceDueDays: p.balanceDueDays ?? 1,
            ...(p.minGuests ? { minGuests: p.minGuests } : {}),
            ...(p.maxGuests ? { maxGuests: p.maxGuests } : {}),
            status: p.status ?? "ACTIVE",
          },
        });
        if (saved) {
          onCapacity(saved.eventsPerDay ?? perDay);
          toast.show(t("vendorConsole.availability.capacitySaved"));
        } else
          setCapacityError(
            problemMessage(problem, t, {
              language,
              fallback: t("vendorConsole.availability.error"),
            }),
          );
      }
    } catch {
      setCapacityError(t("error.offline"));
    }
    setSaving(false);
  }

  const dayName = day ? f.longDay(day.date) : null;
  return (
    <>
      <MonthGrid
        weeks={weeks}
        onPressDay={(cell) => {
          setError(null);
          setNote(cell.note ?? "");
          setDay(cell);
        }}
      />
      <View style={{ gap: space[2] }} accessibilityLabel={t("vendorConsole.availability.key")}>
        <Key
          fill={DAY_FILL.booked}
          label={t("vendorConsole.availability.keyBooked", { count: bookedDays })}
        />
        <Key
          fill={DAY_FILL.full}
          label={t("vendorConsole.availability.keyFull", { count: fullDays })}
        />
        <Key
          fill={DAY_FILL.closed}
          label={t("vendorConsole.availability.keyClosed", { count: closedDays })}
        />
      </View>
      <Section title={t("vendorConsole.availability.perDay")}>
        {canManage ? (
          <View style={{ gap: space[3] }}>
            <TextField
              label={t("vendorConsole.availability.perDayLabel")}
              value={capacity}
              onChangeText={(v) => setCapacity(v.replace(/\D/g, "").slice(0, 2))}
              keyboardType="number-pad"
              helper={t("vendorConsole.availability.perDayHelper", {
                count: validCapacity ? perDay : data.eventsPerDay,
              })}
              error={
                capacity !== "" && !validCapacity
                  ? t("vendorConsole.availability.perDayInvalid")
                  : null
              }
            />
            {capacityError ? <Banner tone="danger">{capacityError}</Banner> : null}
            {capacityError === t("vendorConsole.availability.setupFirst") ? (
              <Button
                variant="secondary"
                label={t("vendorConsole.availability.openProfile")}
                onPress={() => router.push("/vendors/profile")}
              />
            ) : null}
            {validCapacity && perDay !== data.eventsPerDay ? (
              <Button
                variant="secondary"
                loading={saving}
                label={t("vendorConsole.save")}
                onPress={() => void saveCapacity()}
              />
            ) : null}
          </View>
        ) : (
          <Rows>
            <Row
              title={t("vendorConsole.availability.perDayLabel")}
              subtitle={t("vendorConsole.availability.perDayHelper", { count: data.eventsPerDay })}
              trailing={String(data.eventsPerDay)}
              trailingTone="strong"
            />
          </Rows>
        )}
      </Section>
      <BottomSheet
        visible={day !== null}
        onClose={() => setDay(null)}
        title={dayName ? dayName.primary : ""}
        closeLabel={t("vendorConsole.close")}
        footer={
          day && canManage ? (
            <Button
              block
              variant={day.kind === "closed" ? "secondary" : "primary"}
              loading={busy}
              label={t(
                day.kind === "closed"
                  ? "vendorConsole.availability.open"
                  : "vendorConsole.availability.close",
              )}
              onPress={() => void toggle(day)}
            />
          ) : undefined
        }
      >
        {day ? (
          <View style={{ gap: space[3] }}>
            {dayName ? (
              <Text role="bodySmall" tone="muted">
                {dayName.secondary}
              </Text>
            ) : null}
            <Text role="body">
              {day.kind === "full"
                ? t("vendorConsole.availability.sheet.full", { count: day.booked })
                : day.kind === "booked"
                  ? t("vendorConsole.availability.sheet.booked", {
                      count: day.booked,
                      max: data.eventsPerDay,
                    })
                  : day.kind === "closed"
                    ? t("vendorConsole.availability.sheet.closed")
                    : t("vendorConsole.availability.sheet.open")}
            </Text>
            {day.kind === "closed" && day.note ? (
              <Text role="bodySmall" tone="muted">{`\u201C${day.note}\u201D`}</Text>
            ) : null}
            {day.booked > 0 && day.kind !== "closed" && canManage ? (
              <Text role="bodySmall" tone="muted">
                {t("vendorConsole.availability.sheet.standNote")}
              </Text>
            ) : null}
            {canManage && day.kind !== "closed" ? (
              <TextField
                label={t("vendorConsole.availability.note")}
                helper={t("vendorConsole.availability.noteHelper")}
                value={note}
                onChangeText={setNote}
                maxLength={200}
              />
            ) : null}
            {error ? <Banner tone="danger">{error}</Banner> : null}
          </View>
        ) : null}
      </BottomSheet>
    </>
  );
}

function Key({ fill, label }: { fill: ColorToken | null; label: string }) {
  const { colors } = useApp();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: space[3] }}>
      <View
        style={{
          width: 20,
          height: 20,
          borderRadius: radius.sm,
          backgroundColor: fill ? colors[fill] : "transparent",
          borderWidth: 1,
          borderColor: colors.border,
        }}
      />
      <Text role="bodySmall" tone="muted">
        {label}
      </Text>
    </View>
  );
}
