"use client";

import { useActionState } from "react";
import { useAdminT } from "@/components/ops/AdminLanguage";
import { createVenue, setVenueStatus, updateVenue, type VenueState } from "./actions";
import { secondaryButtonLargeClass } from "@/components/business/ui";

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
  const { t } = useAdminT();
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
          {t("admin.venues.market")}
          <select name="marketCode" defaultValue={market} required className={field}>
            {markets.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </label>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1">
          {t("admin.venues.nameEn")}
          <input
            name="name.en"
            defaultValue={initial?.name.en}
            maxLength={120}
            lang="en"
            className={field}
          />
        </label>
        <label className="flex flex-col gap-1">
          {t("admin.venues.nameAm")}
          <input
            name="name.am"
            defaultValue={initial?.name.am}
            maxLength={120}
            lang="am"
            className={field}
          />
        </label>
        <label className="flex flex-col gap-1">
          {t("admin.venues.landmarkEn")}
          <input
            name="landmark.en"
            defaultValue={initial?.landmark.en}
            maxLength={200}
            lang="en"
            className={field}
          />
        </label>
        <label className="flex flex-col gap-1">
          {t("admin.venues.landmarkAm")}
          <input
            name="landmark.am"
            defaultValue={initial?.landmark.am}
            maxLength={200}
            lang="am"
            className={field}
          />
        </label>
        <label className="flex flex-col gap-1">
          {t("admin.venues.address")}
          <input
            name="addressLine"
            defaultValue={initial?.addressLine}
            maxLength={200}
            className={field}
          />
        </label>
        <label className="flex flex-col gap-1">
          {t("admin.venues.city")}
          <input name="city" defaultValue={initial?.city} maxLength={80} className={field} />
        </label>
        <label className="flex flex-col gap-1">
          {t("admin.venues.area")}
          <select name="areaId" defaultValue={initial?.areaId ?? ""} className={field}>
            <option value="">{t("admin.venues.areaNone")}</option>
            {options.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          {t("admin.venues.capacityLabel")}
          <input
            name="capacity"
            inputMode="numeric"
            defaultValue={initial?.capacity}
            className={field}
          />
        </label>
        <label className="flex flex-col gap-1">
          {t("admin.venues.latitude")}
          <input
            name="latitude"
            inputMode="decimal"
            defaultValue={initial?.latitude}
            placeholder="9.0107"
            className={field}
          />
        </label>
        <label className="flex flex-col gap-1">
          {t("admin.venues.longitude")}
          <input
            name="longitude"
            inputMode="decimal"
            defaultValue={initial?.longitude}
            placeholder="38.7613"
            className={field}
          />
        </label>
        <label className="flex flex-col gap-1">
          {t("admin.venues.accessEn")}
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
          {t("admin.venues.accessAm")}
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
      <p className="text-fg-muted">{t("admin.venues.where")}</p>
      {venueId && (liveEvents > 0 || state.needsConfirm) && (
        <label className="flex items-start gap-2">
          <input type="checkbox" name="confirmLiveEvents" className="mt-1" />
          <span>{t("admin.venues.confirmLive", { count: liveEvents })}</span>
        </label>
      )}
      <Message state={state} />
      <button
        disabled={pending}
        className={venueId ? `${secondaryButtonLargeClass} self-start` : primary}
      >
        {venueId ? t("admin.venues.saveChanges") : t("admin.venues.addBtn")}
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
  const { t } = useAdminT();
  const [state, action, pending] = useActionState(
    setVenueStatus.bind(null, venueId, kind),
    {} as VenueState,
  );
  return (
    <form action={action} className="bv-type-body flex max-w-xl flex-col gap-3">
      <p className="text-fg-muted">
        {kind === "archive" ? t("admin.venues.archiveHint") : t("admin.venues.restoreHint")}
      </p>
      <label className="flex flex-col gap-1">
        {t("admin.venues.why")}
        <input name="reason" required minLength={5} maxLength={500} className={field} />
      </label>
      <Message state={state} />
      <button disabled={pending} className={`${secondaryButtonLargeClass} self-start`}>
        {kind === "archive" ? t("admin.venues.archiveBtn") : t("admin.venues.restoreBtn")}
      </button>
    </form>
  );
}
