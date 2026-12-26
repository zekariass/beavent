"use client";

import { useActionState, useState } from "react";
import type { Language } from "@beavent/i18n";
import {
  Field,
  FormMessage,
  Section,
  inputClass,
  secondaryButtonClass,
  secondaryButtonLargeClass,
} from "@/components/business/ui";
import { translator } from "@/lib/i18n";
import { removeCover, saveCoverAlt, uploadCover, type SettingsState } from "./actions";

const idle: SettingsState = {};
const TYPES = ["image/jpeg", "image/png"];
const MAX_BYTES = 10 * 1024 * 1024;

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
      <p className="bv-type-caption text-fg-muted">{t("settings.cover.altHint")}</p>
      <Field label={t("settings.cover.altAm")}>
        <input
          name="alt_am"
          lang="am"
          maxLength={300}
          defaultValue={initial?.am ?? ""}
          className={inputClass}
        />
      </Field>
      <Field label={t("settings.cover.altEn")}>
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

/** The business's cover picture: what is set now, upload (also to replace) with a description in each language, remove. */
export function CoverForm({
  language,
  orgId,
  coverUrl,
  coverAltText,
  hasCover,
}: {
  language: Language;
  orgId: string;
  coverUrl?: string;
  coverAltText?: Record<string, string>;
  hasCover: boolean;
}) {
  const t = translator(language);
  const [state, action, pending] = useActionState(uploadCover.bind(null, language, orgId), idle);
  const [altState, altAction, altPending] = useActionState(
    saveCoverAlt.bind(null, language, orgId),
    idle,
  );
  const [removed, removeAction, removing] = useActionState(
    removeCover.bind(null, language, orgId),
    idle,
  );
  const [preview, setPreview] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const shown = preview ?? (hasCover && !removed.done ? coverUrl : undefined);

  function choose(file: File | undefined) {
    if (preview) URL.revokeObjectURL(preview);
    setPreview(undefined);
    setProblem(undefined);
    if (!file) return;
    if (!TYPES.includes(file.type)) return setProblem(t("settings.cover.wrongType"));
    if (file.size > MAX_BYTES) return setProblem(t("settings.cover.tooLarge"));
    setPreview(URL.createObjectURL(file));
  }

  return (
    <Section title={t("settings.cover.title")}>
      <p className="bv-type-body text-fg-muted">{t("settings.cover.hint")}</p>
      {shown ? (
        // eslint-disable-next-line @next/next/no-img-element -- a local preview or the CDN image the files pipeline made
        <img
          src={shown}
          alt={
            preview
              ? t("settings.cover.new")
              : (coverAltText?.[language] ?? coverAltText?.en) || t("settings.cover.current")
          }
          className="aspect-video w-full max-w-2xl rounded-lg bg-surface object-cover"
        />
      ) : (
        <p className="bv-type-body max-w-2xl rounded-lg border border-dashed border-border-strong p-6 text-fg-muted">
          {t("settings.cover.none")}
        </p>
      )}
      <form action={action} className="flex max-w-2xl flex-col gap-3">
        <label className="flex flex-col gap-2">
          <span className="bv-type-label">
            {shown ? t("settings.cover.replace") : t("settings.cover.choose")}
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
          className={`${secondaryButtonLargeClass} self-start`}
        >
          {pending ? t("settings.cover.uploading") : t("settings.cover.upload")}
        </button>
      </form>
      {hasCover && !preview && !removed.done ? (
        <>
          <form action={altAction} className="flex max-w-2xl flex-col gap-3">
            <AltFields language={language} initial={coverAltText} />
            <FormMessage error={altState.error} done={altState.done} />
            <button disabled={altPending} className={`${secondaryButtonClass} self-start`}>
              {t("settings.cover.saveAlt")}
            </button>
          </form>
          <form action={removeAction} className="flex flex-col gap-2">
            <FormMessage error={removed.error} done={removed.done} />
            <button disabled={removing} className={`${secondaryButtonClass} self-start`}>
              {t("settings.cover.remove")}
            </button>
          </form>
        </>
      ) : null}
    </Section>
  );
}
