import type { Schemas } from "@beavent/api-client";
import {
  defaultDisplayPreferences,
  formatDualTime,
  formatEthiopianTime,
  formatClock,
  toEthiopianTime,
  zoned,
} from "@beavent/calendar";
import { useApp } from "@beavent/native";
import { calendarLanguage } from "@beavent/venue";
import { useRouter } from "expo-router";
import { useState } from "react";

import type { BarAction } from "@/components/action-bar";

export type Visit = Schemas["CalendarAppointment"];

/** The AM/PM of a clock reading, to drop the first one of a range that shares it ("10:00 – 11:30 AM"). */
const meridiem = (hour: number) => (hour < 12 ? "AM" : "PM");

/**
 * A moment or a range in both conventions (DD7, Figma business app): the person's own convention first ("10:00 –
 * 11:30 AM"), the other one muted underneath ("ጠዋት 4:00 – 5:30"). `standard` and `ethiopian` are always the two
 * readings; `ethiopian` is null for people who neither read Amharic nor chose Ethiopian time (the English list stays
 * short); `primary` and `secondary` are the two to show.
 */
export function useRange(zone: string) {
  const { language, display } = useApp();
  return (start: string, end?: string) => {
    const a = zoned(start, zone);
    const b = zoned(end ?? start, zone);
    const single = end === undefined || end === start;
    const et = (h: number, m: number) => toEthiopianTime(h, m);
    const standard = single
      ? formatClock(a.hour, a.minute)
      : meridiem(a.hour) === meridiem(b.hour)
        ? `${formatClock(a.hour, a.minute).replace(/ [AP]M$/, "")} – ${formatClock(b.hour, b.minute)}`
        : `${formatClock(a.hour, a.minute)} – ${formatClock(b.hour, b.minute)}`;
    const ea = et(a.hour, a.minute);
    const eb = et(b.hour, b.minute);
    const ethiopianText = (x: ReturnType<typeof et>) => formatEthiopianTime(x, "am");
    const ethiopianAll = single
      ? ethiopianText(ea)
      : ea.period === eb.period
        ? `${ethiopianText(ea)} – ${ethiopianText(eb).split(" ")[1]}`
        : `${ethiopianText(ea)} – ${ethiopianText(eb)}`;
    const ethiopian =
      language === "am" || display.timeConvention === "ETHIOPIAN" ? ethiopianAll : null;
    const ethiopianFirst = display.timeConvention === "ETHIOPIAN" && ethiopian !== null;
    return {
      standard,
      ethiopian,
      primary: ethiopianFirst ? ethiopian : standard,
      secondary: ethiopianFirst ? standard : ethiopian,
    };
  };
}

/** A moment (epoch ms) as a clock time in the location's zone, the reader's own convention first (DD7). */
export function useClockText(zone: string) {
  const { language } = useApp();
  return (at: number) =>
    formatDualTime(at, defaultDisplayPreferences(calendarLanguage(language), zone)).primary;
}

/** The service's current name in the reader's language, else the name it was booked under. */
export function useServiceName() {
  const { language } = useApp();
  return (item: Schemas["CalendarItem"]) =>
    item.names.service?.[language] ?? item.names.service?.en ?? item.serviceName;
}

/**
 * The next steps for a visit (B-1): accept or decline a request; arrived, start, complete; no-show once it should have
 * started. `bar` is the visit's one or two main actions for the bottom bar (Figma B-VS-01/02: "Check out" and
 * "Arrived", "Decline" and "Accept"); `more` are the other steps, quieter, for the end of the page. Calls `onChanged`
 * after a change so the screen reloads.
 */
export function useVisitActions({
  orgId,
  visit,
  onChanged,
}: {
  orgId: string;
  visit: Visit;
  onChanged: () => void;
}): {
  bar: { primary: BarAction; secondary?: BarAction } | null;
  more: BarAction[];
  error: string | null;
} {
  const { api, t } = useApp();
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const s = visit.status;
  // When the screen opened: a no-show is offered once the visit should have started.
  const [openedAt] = useState(() => Date.now());
  const started = new Date(visit.start).getTime() <= openedAt;

  async function status(to: "ARRIVED" | "IN_PROGRESS" | "COMPLETED" | "NO_SHOW") {
    setBusy(to);
    setError(null);
    const { data } = await api.POST("/v1/orgs/{orgId}/appointments/{appointmentId}/status", {
      params: { path: { orgId, appointmentId: visit.id } },
      body: { status: to },
    });
    setBusy(null);
    if (data) onChanged();
    else setError(t("booking.error"));
  }
  async function answer(accept: boolean) {
    setBusy(accept ? "ACCEPT" : "DECLINE");
    setError(null);
    const { data } = accept
      ? await api.POST("/v1/orgs/{orgId}/appointments/{appointmentId}/accept", {
          params: { path: { orgId, appointmentId: visit.id } },
        })
      : await api.POST("/v1/orgs/{orgId}/appointments/{appointmentId}/decline", {
          params: { path: { orgId, appointmentId: visit.id } },
          body: {},
        });
    setBusy(null);
    if (data) onChanged();
    else setError(t("booking.error"));
  }
  const action = (label: string, key: string, run: () => void): BarAction => ({
    label,
    onPress: run,
    loading: busy === key,
    disabled: busy !== null && busy !== key,
  });
  const checkOut = (key = "CHECKOUT") =>
    action(t("counter.checkout.link"), key, () => router.push(`/checkout/${visit.id}`));
  const arrived = action(t("portal.calendar.arrived"), "ARRIVED", () => void status("ARRIVED"));
  const start = action(t("portal.calendar.start"), "IN_PROGRESS", () => void status("IN_PROGRESS"));
  const complete = action(
    t("portal.calendar.complete"),
    "COMPLETED",
    () => void status("COMPLETED"),
  );
  const noShow = action(t("portal.calendar.noShow"), "NO_SHOW", () => void status("NO_SHOW"));

  if (s === "REQUESTED")
    return {
      bar: {
        primary: action(t("portal.calendar.accept"), "ACCEPT", () => void answer(true)),
        secondary: action(t("portal.calendar.decline"), "DECLINE", () => void answer(false)),
      },
      more: [],
      error,
    };
  if (s === "CONFIRMED")
    return {
      bar: { primary: arrived, secondary: checkOut() },
      more: [start, complete, ...(started ? [noShow] : [])],
      error,
    };
  if (s === "ARRIVED")
    return {
      bar: { primary: start, secondary: checkOut() },
      more: [complete, ...(started ? [noShow] : [])],
      error,
    };
  if (s === "IN_PROGRESS")
    return { bar: { primary: checkOut(), secondary: complete }, more: [], error };
  return { bar: null, more: [], error };
}
