"use client";

import { DateInput, TimeInput } from "@/components/business/DateTimeInputs";
import { useActionState, useState, type ReactNode } from "react";
import type { Language } from "@beavent/i18n";
import {
  buttonClass,
  Field,
  FormMessage,
  inputClass,
  secondaryButtonClass,
  secondaryButtonLargeClass,
} from "@/components/business/ui";
import { translator } from "@/lib/i18n";
import {
  removeCover,
  saveContent,
  saveCoverAlt,
  saveDetails,
  saveSchedule,
  saveSettings,
  saveVenue,
  submitEvent,
  uploadCover,
  type EventState,
} from "../actions";
import { Repeater } from "./Repeater";

const idle: EventState = {};

function Save({ pending, label }: { pending: boolean; label: string }) {
  return (
    <button disabled={pending} className={`self-start ${buttonClass}`}>
      {label}
    </button>
  );
}

export interface DetailsInitial {
  am: { title: string; summary: string; description: string };
  en: { title: string; summary: string; description: string };
}

/** Title, summary and description in Amharic and English. */
export function DetailsForm({
  language,
  orgId,
  eventId,
  initial,
  categoryLabel,
}: {
  language: Language;
  orgId: string;
  eventId: string;
  initial: DetailsInitial;
  categoryLabel: string;
}) {
  const t = translator(language);
  const [state, action, pending] = useActionState(
    saveDetails.bind(null, language, orgId, eventId),
    idle,
  );
  const order = language === "am" ? (["am", "en"] as const) : (["en", "am"] as const);
  return (
    <form action={action} className="flex max-w-2xl flex-col gap-6">
      <p className="bv-type-caption text-fg-muted">
        {t("portal.events.details.category", { category: categoryLabel })}
      </p>
      {order.map((lang) => (
        <fieldset key={lang} className="flex flex-col gap-4">
          <legend className="bv-type-title2 mb-3">
            {t(lang === "am" ? "portal.events.details.amharic" : "portal.events.details.english")}
          </legend>
          <Field label={t("portal.events.details.titleLabel")}>
            <input
              name={`title.${lang}`}
              lang={lang}
              minLength={3}
              maxLength={120}
              defaultValue={initial[lang].title}
              className={inputClass}
            />
          </Field>
          <Field label={t("portal.events.details.summary")}>
            <textarea
              name={`summary.${lang}`}
              lang={lang}
              rows={2}
              maxLength={280}
              defaultValue={initial[lang].summary}
              className={inputClass}
            />
          </Field>
          <Field
            label={t("portal.events.details.description")}
            hint={t("portal.events.details.descriptionHint")}
          >
            <textarea
              name={`description.${lang}`}
              lang={lang}
              rows={8}
              maxLength={8000}
              defaultValue={initial[lang].description}
              className={inputClass}
            />
          </Field>
        </fieldset>
      ))}
      <p className="bv-type-caption text-fg-muted">{t("portal.events.details.other")}</p>
      <FormMessage error={state.error} done={state.done} />
      <Save pending={pending} label={t("portal.events.save")} />
    </form>
  );
}

export interface ScheduleInitial {
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  doorsTime: string;
  timezone: string;
  current?: string;
}

/** When it starts and ends, in Ethiopian local time. */
export function ScheduleForm({
  language,
  orgId,
  eventId,
  initial,
  multiDay,
  locked,
}: {
  language: Language;
  orgId: string;
  eventId: string;
  initial: ScheduleInitial;
  multiDay: boolean;
  locked: boolean;
}) {
  const t = translator(language);
  const [state, action, pending] = useActionState(
    saveSchedule.bind(null, language, orgId, eventId),
    idle,
  );
  return (
    <form action={action} className="flex max-w-2xl flex-col gap-5">
      <input type="hidden" name="timezone" value={initial.timezone} />
      <p className="bv-type-caption text-fg-muted">
        {t(multiDay ? "portal.events.schedule.multi" : "portal.events.schedule.single")}{" "}
        {t("portal.events.schedule.zone")}
      </p>
      {initial.current ? (
        <p className="bv-type-label">
          {t("portal.events.schedule.current", { text: initial.current })}
        </p>
      ) : null}
      <fieldset disabled={locked} className="flex flex-col gap-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("portal.events.schedule.starts")}>
            <DateInput
              language={language}
              name="startDate"
              required
              defaultValue={initial.startDate}
              className={inputClass}
            />
          </Field>
          <Field label={t("portal.events.schedule.startTime")}>
            <TimeInput
              language={language}
              name="startTime"
              required
              defaultValue={initial.startTime}
              className={inputClass}
            />
          </Field>
          {multiDay ? (
            <Field label={t("portal.events.schedule.ends")}>
              <DateInput
                language={language}
                name="endDate"
                required
                defaultValue={initial.endDate}
                className={inputClass}
              />
            </Field>
          ) : null}
          <Field label={t("portal.events.schedule.endTime")}>
            <TimeInput
              language={language}
              name="endTime"
              required
              defaultValue={initial.endTime}
              className={inputClass}
            />
          </Field>
        </div>
        <Field label={t("portal.events.schedule.doors")}>
          <TimeInput
            language={language}
            name="doorsTime"
            defaultValue={initial.doorsTime}
            className={inputClass}
          />
        </Field>
      </fieldset>
      {locked ? (
        <p className="bv-type-caption text-fg-muted">{t("portal.events.schedule.locked")}</p>
      ) : null}
      <FormMessage error={state.error} done={state.done} />
      {locked ? null : <Save pending={pending} label={t("portal.events.save")} />}
    </form>
  );
}

export interface VenueInitial {
  type: "NONE" | "OWN_LOCATION" | "SHARED_VENUE";
  locationId?: string;
  placeId?: string;
  placeName?: string;
  online: boolean;
  provider: string;
  linkSet: boolean;
  instructions: string;
  revealDate: string;
  revealTime: string;
}

const PROVIDERS = [
  "ZOOM",
  "GOOGLE_MEET",
  "YOUTUBE_LIVE",
  "FACEBOOK_LIVE",
  "TELEGRAM",
  "CUSTOM",
] as const;

/** An own place, a shared venue and/or online. The shared-venue search is a separate GET form on the page. */
export function VenueForm({
  language,
  orgId,
  eventId,
  initial,
  locations,
  venues,
  query,
  locked,
}: {
  language: Language;
  orgId: string;
  eventId: string;
  initial: VenueInitial;
  locations: { id: string; name: string }[];
  venues: { id: string; name: string; landmark?: string; city?: string }[];
  query: string;
  locked: boolean;
}) {
  const t = translator(language);
  const [state, action, pending] = useActionState(
    saveVenue.bind(null, language, orgId, eventId),
    idle,
  );
  const [place, setPlace] = useState<"none" | "own" | "shared">(
    query
      ? "shared"
      : initial.type === "OWN_LOCATION"
        ? "own"
        : initial.type === "SHARED_VENUE"
          ? "shared"
          : "none",
  );
  const [online, setOnline] = useState(initial.online);
  const choices =
    initial.placeId && !venues.some((v) => v.id === initial.placeId)
      ? [{ id: initial.placeId, name: initial.placeName ?? "" }, ...venues]
      : venues;
  return (
    <form action={action} className="flex max-w-2xl flex-col gap-5">
      <fieldset disabled={locked} className="flex flex-col gap-5">
        <Field label={t("portal.events.venue.place")}>
          <select
            name="place"
            value={place}
            onChange={(e) => setPlace(e.target.value as "none" | "own" | "shared")}
            className={inputClass}
          >
            <option value="none">{t("portal.events.venue.none")}</option>
            <option value="own">{t("portal.events.venue.own")}</option>
            <option value="shared">{t("portal.events.venue.shared")}</option>
          </select>
        </Field>
        {place === "own" ? (
          <Field label={t("portal.events.venue.ownPlace")}>
            <select
              name="locationId"
              defaultValue={initial.locationId ?? ""}
              required
              className={inputClass}
            >
              <option value="" disabled />
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
        {place === "shared" ? (
          <Field label={t("portal.events.venue.shared")}>
            <select
              name="placeId"
              defaultValue={initial.placeId ?? ""}
              required
              className={inputClass}
            >
              <option value="" disabled />
              {choices.map((v) => (
                <option key={v.id} value={v.id}>
                  {[v.name, v.landmark, v.city].filter(Boolean).join(" · ")}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
        <label className="flex min-h-11 items-center gap-3">
          <input
            type="checkbox"
            checked={online}
            onChange={(e) => setOnline(e.target.checked)}
            className="size-5 accent-primary"
          />
          <span className="bv-type-label">{t("portal.events.venue.online")}</span>
        </label>
        {online ? (
          <div className="flex flex-col gap-5">
            <Field label={t("portal.events.venue.onlineProvider")}>
              <select
                name="onlineProvider"
                defaultValue={initial.provider || "ZOOM"}
                className={inputClass}
              >
                {PROVIDERS.map((p) => (
                  <option key={p} value={p}>
                    {t(`portal.events.provider.${p}`)}
                  </option>
                ))}
              </select>
            </Field>
            <Field
              label={t("portal.events.venue.onlineUrl")}
              hint={
                initial.linkSet
                  ? `${t("portal.events.venue.onlineSet")} ${t("portal.events.venue.onlineUrlHint")}`
                  : t("portal.events.venue.onlineUrlHint")
              }
            >
              <input type="url" name="onlineUrl" maxLength={500} className={inputClass} />
            </Field>
            <Field label={t("portal.events.venue.instructions")}>
              <textarea
                name="instructions"
                rows={3}
                maxLength={500}
                defaultValue={initial.instructions}
                className={inputClass}
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t("portal.events.venue.reveal")}>
                <DateInput
                  language={language}
                  name="revealDate"
                  defaultValue={initial.revealDate}
                  className={inputClass}
                />
              </Field>
              <Field label={t("portal.events.venue.revealTime")}>
                <TimeInput
                  language={language}
                  name="revealTime"
                  defaultValue={initial.revealTime}
                  className={inputClass}
                />
              </Field>
            </div>
          </div>
        ) : null}
      </fieldset>
      {locked ? (
        <p className="bv-type-caption text-fg-muted">{t("portal.events.schedule.locked")}</p>
      ) : null}
      <FormMessage error={state.error} done={state.done} />
      {locked ? null : <Save pending={pending} label={t("portal.events.save")} />}
    </form>
  );
}

type Row = Record<string, string>;

export interface ContentInitial {
  agenda: Row[];
  lineup: Row[];
  faqs: Row[];
  highlights: Row[];
  links: Row[];
  cohosts: Row[];
}

/** Agenda, line-up, questions, highlights and links, each as a list of rows. */
export function ContentForm({
  language,
  orgId,
  eventId,
  initial,
}: {
  language: Language;
  orgId: string;
  eventId: string;
  initial: ContentInitial;
}) {
  const t = translator(language);
  const [state, action, pending] = useActionState(
    saveContent.bind(null, language, orgId, eventId),
    idle,
  );
  const add = t("portal.events.content.add");
  const remove = t("portal.events.content.remove");
  const L = (key: string, label: string) => ({
    key,
    label,
    lang: key.endsWith(".am") ? ("am" as const) : key.endsWith(".en") ? ("en" as const) : undefined,
  });
  return (
    <form action={action} className="flex max-w-2xl flex-col gap-8">
      <p className="bv-type-body text-fg-muted">{t("portal.events.content.hint")}</p>
      <Repeater
        group="agenda"
        title={t("portal.events.content.agenda")}
        initial={initial.agenda}
        addLabel={add}
        removeLabel={remove}
        fields={[
          { key: "time", label: t("portal.events.content.agendaTime"), inputType: "time" },
          L("title.en", t("portal.events.content.agendaTitleEn")),
          L("title.am", t("portal.events.content.agendaTitleAm")),
        ]}
      />
      <Repeater
        group="lineup"
        title={t("portal.events.content.lineup")}
        initial={initial.lineup}
        addLabel={add}
        removeLabel={remove}
        fields={[
          { key: "name", label: t("portal.events.content.personName") },
          L("role.en", t("portal.events.content.personRoleEn")),
          L("role.am", t("portal.events.content.personRoleAm")),
        ]}
      />
      <Repeater
        group="faq"
        title={t("portal.events.content.faqs")}
        initial={initial.faqs}
        addLabel={add}
        removeLabel={remove}
        fields={[
          L("question.en", t("portal.events.content.questionEn")),
          L("answer.en", t("portal.events.content.answerEn")),
          L("question.am", t("portal.events.content.questionAm")),
          L("answer.am", t("portal.events.content.answerAm")),
        ]}
      />
      <Repeater
        group="highlight"
        title={t("portal.events.content.highlights")}
        initial={initial.highlights}
        addLabel={add}
        removeLabel={remove}
        fields={[
          L("text.en", t("portal.events.content.highlightEn")),
          L("text.am", t("portal.events.content.highlightAm")),
        ]}
      />
      <Repeater
        group="link"
        title={t("portal.events.content.links")}
        initial={initial.links}
        addLabel={add}
        removeLabel={remove}
        fields={[
          { key: "label", label: t("portal.events.content.linkLabel") },
          { key: "url", label: t("portal.events.content.linkUrl"), inputType: "url" },
        ]}
      />
      <div className="flex flex-col gap-2">
        <Repeater
          group="cohost"
          title={t("portal.events.content.cohosts")}
          initial={initial.cohosts}
          addLabel={add}
          removeLabel={remove}
          fields={[
            { key: "name", label: t("portal.events.content.cohostName") },
            { key: "url", label: t("portal.events.content.cohostUrl"), inputType: "url" },
          ]}
        />
        <p className="bv-type-caption text-fg-muted">{t("portal.events.content.cohostsHint")}</p>
      </div>
      <FormMessage error={state.error} done={state.done} />
      <Save pending={pending} label={t("portal.events.save")} />
    </form>
  );
}

const COVER_TYPES = ["image/jpeg", "image/png"];
const COVER_MAX_BYTES = 10 * 1024 * 1024;

/** The optional description of the picture for people who cannot see it, one field per language. */
function AltFields({
  language,
  initial,
}: {
  language: Language;
  initial?: Record<string, string>;
}) {
  const t = translator(language);
  return (
    <div className="flex flex-col gap-3">
      <p className="bv-type-caption text-fg-muted">{t("portal.events.cover.altHint")}</p>
      <Field label={t("portal.events.cover.altAm")}>
        <input
          name="alt_am"
          lang="am"
          maxLength={300}
          defaultValue={initial?.am ?? ""}
          className={inputClass}
        />
      </Field>
      <Field label={t("portal.events.cover.altEn")}>
        <input
          name="alt_en"
          lang="en"
          maxLength={300}
          defaultValue={initial?.en ?? ""}
          className={inputClass}
        />
      </Field>
    </div>
  );
}

/**
 * The cover picture: what is set now, a preview of the chosen file, upload (also to replace) and remove, with its
 * description (alt text) per language.
 */
export function CoverForm({
  language,
  orgId,
  eventId,
  coverUrl,
  coverFileId,
  coverAltText,
}: {
  language: Language;
  orgId: string;
  eventId: string;
  coverUrl?: string;
  coverFileId?: string;
  coverAltText?: Record<string, string>;
}) {
  const t = translator(language);
  const [altState, altAction, altPending] = useActionState(
    saveCoverAlt.bind(null, language, orgId, eventId, coverFileId ?? ""),
    idle,
  );
  const [state, action, pending] = useActionState(
    uploadCover.bind(null, language, orgId, eventId),
    idle,
  );
  const [removed, removeAction, removing] = useActionState(
    removeCover.bind(null, language, orgId, eventId),
    idle,
  );
  const [preview, setPreview] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const shown = preview ?? (state.done && !removed.done ? coverUrl : undefined) ?? coverUrl;
  const hasCover = Boolean(shown) && !(removed.done && !preview);

  function choose(file: File | undefined) {
    if (preview) URL.revokeObjectURL(preview);
    setPreview(undefined);
    setProblem(undefined);
    if (!file) return;
    if (!COVER_TYPES.includes(file.type)) return setProblem(t("portal.events.cover.wrongType"));
    if (file.size > COVER_MAX_BYTES) return setProblem(t("portal.events.cover.tooLarge"));
    setPreview(URL.createObjectURL(file));
  }

  return (
    <section className="flex max-w-2xl flex-col gap-3">
      <h2 className="bv-type-title2">{t("portal.events.cover.title")}</h2>
      <p className="bv-type-body text-fg-muted">{t("portal.events.cover.hint")}</p>
      {hasCover ? (
        // eslint-disable-next-line @next/next/no-img-element -- a local preview or the CDN image the files pipeline made
        <img
          src={shown}
          alt={
            preview
              ? t("portal.events.cover.new")
              : (coverAltText?.[language] ?? coverAltText?.en) || t("portal.events.cover.current")
          }
          className="aspect-video w-full rounded-lg bg-surface object-cover"
        />
      ) : (
        <p className="bv-type-body rounded-lg border border-dashed border-border-strong p-6 text-fg-muted">
          {t("portal.events.cover.none")}
        </p>
      )}
      <form action={action} className="flex flex-col gap-3">
        <label className="flex flex-col gap-2">
          <span className="bv-type-label">
            {hasCover ? t("portal.events.cover.replace") : t("portal.events.cover.choose")}
          </span>
          <input
            type="file"
            name="cover"
            accept="image/jpeg,image/png"
            onChange={(e) => choose(e.target.files?.[0])}
            className={inputClass}
          />
        </label>
        {problem ? (
          <p role="alert" className="bv-type-body text-danger">
            {problem}
          </p>
        ) : null}
        {preview ? <AltFields language={language} initial={coverAltText} /> : null}
        <FormMessage error={state.error} done={state.done} />
        <button
          disabled={pending || !preview || Boolean(problem)}
          className={`self-start ${secondaryButtonLargeClass}`}
        >
          {pending ? t("portal.events.cover.uploading") : t("portal.events.cover.upload")}
        </button>
      </form>
      {hasCover && !preview && coverFileId ? (
        <form action={altAction} className="flex flex-col gap-3">
          <AltFields language={language} initial={coverAltText} />
          <FormMessage error={altState.error} done={altState.done} />
          <button disabled={altPending} className={`self-start ${secondaryButtonClass}`}>
            {t("portal.events.cover.saveAlt")}
          </button>
        </form>
      ) : null}
      {hasCover && !preview ? (
        <form action={removeAction} className="flex flex-col gap-2">
          <FormMessage error={removed.error} done={removed.done} />
          <button disabled={removing} className={`self-start ${secondaryButtonClass}`}>
            {t("portal.events.cover.remove")}
          </button>
        </form>
      ) : null}
    </section>
  );
}

export interface SettingsInitial {
  refundPolicy: string;
  refundPolicyText: string;
  minAge: string;
  maxTicketsPerOrder: number;
  waitlist: boolean;
  transfers: boolean;
  askMarketingConsent: boolean;
}

const REFUNDS = ["NO_REFUNDS", "UNTIL_1_DAY", "UNTIL_7_DAYS", "UNTIL_30_DAYS", "CUSTOM"] as const;

export function SettingsForm({
  language,
  orgId,
  eventId,
  initial,
}: {
  language: Language;
  orgId: string;
  eventId: string;
  initial: SettingsInitial;
}) {
  const t = translator(language);
  const [state, action, pending] = useActionState(
    saveSettings.bind(null, language, orgId, eventId),
    idle,
  );
  const [policy, setPolicy] = useState(initial.refundPolicy);
  const check = (name: string, label: string, checked: boolean) => (
    <label className="flex min-h-11 items-center gap-3">
      <input
        type="checkbox"
        name={name}
        defaultChecked={checked}
        className="size-5 accent-primary"
      />
      <span className="bv-type-body">{label}</span>
    </label>
  );
  return (
    <form action={action} className="flex max-w-2xl flex-col gap-5">
      <Field label={t("portal.events.settings.refunds")}>
        <select
          name="refundPolicy"
          value={policy}
          onChange={(e) => setPolicy(e.target.value)}
          className={inputClass}
        >
          {REFUNDS.map((r) => (
            <option key={r} value={r}>
              {t(`portal.events.refund.${r}`)}
            </option>
          ))}
        </select>
      </Field>
      {policy === "CUSTOM" ? (
        <Field label={t("portal.events.settings.refundText")}>
          <textarea
            name="refundPolicyText"
            rows={3}
            maxLength={500}
            defaultValue={initial.refundPolicyText}
            className={inputClass}
          />
        </Field>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("portal.events.settings.minAge")}>
          <input
            type="number"
            name="minAge"
            min={0}
            max={25}
            defaultValue={initial.minAge}
            className={inputClass}
          />
        </Field>
        <Field label={t("portal.events.settings.maxPerOrder")}>
          <input
            type="number"
            name="maxTicketsPerOrder"
            min={1}
            max={500}
            defaultValue={initial.maxTicketsPerOrder}
            className={inputClass}
          />
        </Field>
      </div>
      <div className="flex flex-col gap-1">
        {check("waitlist", t("portal.events.settings.waitlist"), initial.waitlist)}
        <p className="bv-type-caption max-w-prose ps-8 text-fg-muted">
          {t("event-waitlist.console.offRule")}
        </p>
      </div>
      {check("transfers", t("portal.events.settings.transfers"), initial.transfers)}
      {check(
        "askMarketingConsent",
        t("portal.events.settings.consent"),
        initial.askMarketingConsent,
      )}
      <FormMessage error={state.error} done={state.done} />
      <Save pending={pending} label={t("portal.events.save")} />
    </form>
  );
}

/** Send for review, or publish now or later. */
export function SubmitForm({
  language,
  orgId,
  eventId,
  children,
}: {
  language: Language;
  orgId: string;
  eventId: string;
  /** Beside the buttons, outside the form (for example a delete action with its own form). */
  children?: ReactNode;
}) {
  const t = translator(language);
  const [state, action, pending] = useActionState(
    submitEvent.bind(null, language, orgId, eventId),
    idle,
  );
  const [later, setLater] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <form action={action} className="contents">
        {later ? (
          <div className="grid w-full max-w-2xl gap-4 sm:grid-cols-2">
            <Field label={t("portal.events.review.publishAt")}>
              <DateInput language={language} name="publishDate" required className={inputClass} />
            </Field>
            <Field label={t("portal.events.review.publishTime")}>
              <TimeInput language={language} name="publishTime" required className={inputClass} />
            </Field>
          </div>
        ) : null}
        <FormMessage error={state.error} />
        <button disabled={pending} className={buttonClass}>
          {t("portal.events.review.submit")}
        </button>
        <button
          type="button"
          aria-pressed={later}
          onClick={() => setLater(!later)}
          className={`${secondaryButtonClass} min-h-12 px-5 font-semibold ${later ? "bg-surface" : ""}`}
        >
          {t("portal.events.review.publishLater")}
        </button>
      </form>
      {children}
    </div>
  );
}
