"use client";

import { useActionState } from "react";
import { createVenue, setVenueStatus, updateVenue, type VenueState } from "./actions";

const field =
  "min-h-12 rounded-lg border border-border-strong bg-surface-raised px-4 py-2 outline-none focus:border-primary focus:ring-1 focus:ring-primary";
const primary =
  "self-start inline-flex min-h-12 items-center rounded-lg bg-brand-gradient px-5 font-semibold text-on-gradient hover:opacity-90 disabled:opacity-50";

export interface AreaOption {
  id: string;
  label: string;
}

export interface VenueValues {
  marketCode: string;
  name: Record<string, string>;
  landmark: Record<string, string>;
  accessibility: Record<string, string>;
  addressLine?: string;
  city?: string;
  areaId?: string;
  latitude?: number;
  longitude?: number;
  capacity?: number;
}

function Message({ state }: { state: VenueState }) {
  return (
    <>
      {state.error && (
        <p role="alert" className="text-danger">
          {state.error}
        </p>
      )}
      {state.done && <p className="text-success">{state.done}</p>}
    </>
  );
}

/** The fields of a venue, for adding and for changing. */
export function VenueForm({
  venueId,
  markets,
  areas,
  initial,
  liveEvents = 0,
}: {
  venueId?: string;
  markets: string[];
  areas: Record<string, AreaOption[]>;
  initial?: VenueValues;
  liveEvents?: number;
}) {
  const [state, action, pending] = useActionState(
    venueId ? updateVenue.bind(null, venueId) : createVenue,
    {} as VenueState,
  );
  const market = initial?.marketCode ?? markets[0];
  const options = areas[venueId ? market : "*"] ?? Object.values(areas).flat();
  return (
    <form action={action} className="bv-type-body flex max-w-2xl flex-col gap-3">
      {venueId ? (
        <input type="hidden" name="marketCode" value={market} />
      ) : (
        <label className="flex flex-col gap-1">
          Market
          <select name="marketCode" defaultValue={market} required className={field}>
            {markets.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </label>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1">
          Name (English)
          <input
            name="name.en"
            defaultValue={initial?.name.en}
            maxLength={120}
            lang="en"
            className={field}
          />
        </label>
        <label className="flex flex-col gap-1">
          Name (Amharic)
          <input
            name="name.am"
            defaultValue={initial?.name.am}
            maxLength={120}
            lang="am"
            className={field}
          />
        </label>
        <label className="flex flex-col gap-1">
          Landmark (English), for example “Behind the stadium”
          <input
            name="landmark.en"
            defaultValue={initial?.landmark.en}
            maxLength={200}
            lang="en"
            className={field}
          />
        </label>
        <label className="flex flex-col gap-1">
          Landmark (Amharic)
          <input
            name="landmark.am"
            defaultValue={initial?.landmark.am}
            maxLength={200}
            lang="am"
            className={field}
          />
        </label>
        <label className="flex flex-col gap-1">
          Address line
          <input
            name="addressLine"
            defaultValue={initial?.addressLine}
            maxLength={200}
            className={field}
          />
        </label>
        <label className="flex flex-col gap-1">
          City
          <input name="city" defaultValue={initial?.city} maxLength={80} className={field} />
        </label>
        <label className="flex flex-col gap-1">
          Area (sub-city or region)
          <select name="areaId" defaultValue={initial?.areaId ?? ""} className={field}>
            <option value="">None</option>
            {options.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          Capacity (people)
          <input
            name="capacity"
            inputMode="numeric"
            defaultValue={initial?.capacity}
            className={field}
          />
        </label>
        <label className="flex flex-col gap-1">
          Latitude
          <input
            name="latitude"
            inputMode="decimal"
            defaultValue={initial?.latitude}
            placeholder="9.0107"
            className={field}
          />
        </label>
        <label className="flex flex-col gap-1">
          Longitude
          <input
            name="longitude"
            inputMode="decimal"
            defaultValue={initial?.longitude}
            placeholder="38.7613"
            className={field}
          />
        </label>
        <label className="flex flex-col gap-1">
          Accessibility notes (English)
          <textarea
            name="accessibility.en"
            defaultValue={initial?.accessibility.en}
            rows={2}
            maxLength={500}
            lang="en"
            className={field}
          />
        </label>
        <label className="flex flex-col gap-1">
          Accessibility notes (Amharic)
          <textarea
            name="accessibility.am"
            defaultValue={initial?.accessibility.am}
            rows={2}
            maxLength={500}
            lang="am"
            className={field}
          />
        </label>
      </div>
      <p className="text-fg-muted">
        Say where it is with a landmark, an address or a point on the map (both coordinates).
      </p>
      {venueId && (liveEvents > 0 || state.needsConfirm) && (
        <label className="flex items-start gap-2">
          <input type="checkbox" name="confirmLiveEvents" className="mt-1" />
          <span>
            {liveEvents} live event{liveEvents === 1 ? " is" : "s are"} held here and would show a
            changed name or place. Tick to confirm the change.
          </span>
        </label>
      )}
      <Message state={state} />
      <button disabled={pending} className={primary}>
        {venueId ? "Save changes" : "Add venue"}
      </button>
    </form>
  );
}

/** Archive (off the picker) or restore, with the reason for the audit log. */
export function StatusForm({
  venueId,
  action: kind,
}: {
  venueId: string;
  action: "archive" | "restore";
}) {
  const [state, action, pending] = useActionState(
    setVenueStatus.bind(null, venueId, kind),
    {} as VenueState,
  );
  return (
    <form action={action} className="bv-type-body flex max-w-xl flex-col gap-3">
      <p className="text-fg-muted">
        {kind === "archive"
          ? "An archived venue can no longer be picked. Events already held there keep it."
          : "The venue can be picked again."}
      </p>
      <label className="flex flex-col gap-1">
        Why (audited)
        <input name="reason" required minLength={5} maxLength={500} className={field} />
      </label>
      <Message state={state} />
      <button disabled={pending} className={primary}>
        {kind === "archive" ? "Archive venue" : "Restore venue"}
      </button>
    </form>
  );
}
