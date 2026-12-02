"use client";

import { useActionState, useState, useTransition } from "react";
import type { Language } from "@beavent/i18n";
import {
  buttonClass,
  Field,
  FormMessage,
  inputClass,
  secondaryButtonLargeClass,
} from "@/components/business/ui";
import { translator } from "@/lib/i18n";
import { saveClass, type ClassState } from "../class-actions";
import { ClashList } from "./ClashList";

export interface ClassFormData {
  locations: { id: string; name: string }[];
  staff: { id: string; name: string; locationIds: string[] }[];
  rooms: { id: string; name: string; locationId: string; capacity?: number }[];
  initial: { locationId: string; instructorId: string; roomId: string; capacity: string };
}

/**
 * Where, by whom and in which room a class is held. Saving keeps the instructor and the room on every date; if either
 * is already busy at one of them nothing is saved and the clashes are listed. "Check" looks without saving.
 */
export function ClassForm({
  language,
  orgId,
  eventId,
  zone,
  locked,
  data,
}: {
  language: Language;
  orgId: string;
  eventId: string;
  zone: string;
  locked: boolean;
  data: ClassFormData;
}) {
  const t = translator(language);
  const [state, action, pending] = useActionState(
    saveClass.bind(null, language, orgId, eventId),
    {} as ClassState,
  );
  // Submitted by hand so a refused save does not reset the form: what was chosen stays while the clashes are read.
  const [, startTransition] = useTransition();
  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
    startTransition(() => action(data));
  };
  const [locationId, setLocationId] = useState(
    data.initial.locationId || (data.locations.length === 1 ? data.locations[0]!.id : ""),
  );
  const [roomId, setRoomId] = useState(data.initial.roomId);
  // Kept in state so a refused save (the clashes) does not clear what was chosen.
  const [instructorId, setInstructorId] = useState(data.initial.instructorId);
  const [capacity, setCapacity] = useState(data.initial.capacity);
  const staff = data.staff.filter((s) => s.locationIds.includes(locationId));
  const rooms = data.rooms.filter((r) => r.locationId === locationId);
  const room = rooms.find((r) => r.id === roomId);
  const empty = locationId !== "" && (staff.length === 0 || rooms.length === 0);
  return (
    <form onSubmit={submit} className="flex max-w-2xl flex-col gap-5">
      <p className="bv-type-body max-w-prose text-fg-muted">{t("events.class.intro")}</p>
      {locked ? <p className="bv-type-caption text-fg-muted">{t("events.class.locked")}</p> : null}
      <fieldset disabled={locked} className="flex flex-col gap-5">
        <Field label={t("events.class.place")}>
          <select
            name="locationId"
            value={locationId}
            required
            onChange={(e) => {
              setLocationId(e.target.value);
              setRoomId("");
            }}
            className={inputClass}
          >
            <option value="" disabled />
            {data.locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("events.class.instructor")}>
          <select
            name="instructorStaffId"
            value={staff.some((s) => s.id === instructorId) ? instructorId : ""}
            onChange={(e) => setInstructorId(e.target.value)}
            required
            className={inputClass}
          >
            <option value="" disabled />
            {staff.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("events.class.room")}>
          <select
            name="roomResourceId"
            value={rooms.some((r) => r.id === roomId) ? roomId : ""}
            onChange={(e) => setRoomId(e.target.value)}
            required
            className={inputClass}
          >
            <option value="" disabled />
            {rooms.map((r) => (
              <option key={r.id} value={r.id}>
                {r.capacity ? `${r.name} · ${r.capacity}` : r.name}
              </option>
            ))}
          </select>
        </Field>
        <Field
          label={t("events.class.capacity")}
          hint={
            room?.capacity
              ? t("events.class.capacityHint", { count: room.capacity })
              : room
                ? t("events.class.capacityNoRoomSize")
                : undefined
          }
        >
          <input
            type="number"
            name="capacity"
            min={1}
            max={room?.capacity ?? 5000}
            value={capacity}
            onChange={(e) => setCapacity(e.target.value)}
            required={room !== undefined && !room.capacity}
            className={inputClass}
          />
        </Field>
      </fieldset>
      {empty && staff.length === 0 ? (
        <p className="bv-type-caption text-fg-muted">{t("events.class.noTeam")}</p>
      ) : null}
      {empty && rooms.length === 0 ? (
        <p className="bv-type-caption text-fg-muted">{t("events.class.noRooms")}</p>
      ) : null}
      {state.clashes ? <ClashList language={language} clashes={state.clashes} zone={zone} /> : null}
      <FormMessage error={state.error} done={state.done} />
      {locked ? null : (
        <div className="flex flex-wrap items-center gap-3">
          <button name="intent" value="save" disabled={pending} className={buttonClass}>
            {t("events.class.save")}
          </button>
          <button
            name="intent"
            value="check"
            disabled={pending}
            className={secondaryButtonLargeClass}
          >
            {t("events.class.check")}
          </button>
        </div>
      )}
    </form>
  );
}
