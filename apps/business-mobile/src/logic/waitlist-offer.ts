import { addDays, localDateOf, partOfDay } from "@beavent/venue";

/**
 * Offering a waiting person a time by hand (the waitlist screen's sheet): which days of the week shown have free times,
 * which day to show, and that day's times by part of the day. Pure, so the sheet only draws.
 */

/** A free time from `GET /v1/orgs/{orgId}/waitlist/{entryId}/times`. */
export interface FreeTime {
  start: string;
  end: string;
  staffId: string;
  staffName?: string | null;
}

/** The local dates (in the place's zone) that have at least one free time. */
export function daysWithTimes(times: readonly FreeTime[], zone: string): Set<string> {
  return new Set(times.map((x) => localDateOf(x.start, zone)));
}

/**
 * The day to show: the one the person chose if it is in the seven days from `from`, else the first day with a free time,
 * else `from`.
 */
export function dayToShow(
  chosen: string | null,
  from: string,
  times: readonly FreeTime[],
  zone: string,
): string {
  if (chosen && chosen >= from && chosen <= addDays(from, 6)) return chosen;
  const first = times[0];
  return first ? localDateOf(first.start, zone) : from;
}

/** One day's free times in morning, afternoon and evening (empty parts left out), earliest first. */
export function timesByPart(
  times: readonly FreeTime[],
  day: string,
  zone: string,
): { part: "morning" | "afternoon" | "evening"; times: FreeTime[] }[] {
  const ofDay = times.filter((x) => localDateOf(x.start, zone) === day);
  return (["morning", "afternoon", "evening"] as const)
    .map((part) => ({ part, times: ofDay.filter((x) => partOfDay(x.start, zone) === part) }))
    .filter((p) => p.times.length > 0);
}

/** The week before `from`, never before today. */
export function earlierWeek(from: string, today: string): string {
  const back = addDays(from, -7);
  return back < today ? today : back;
}
