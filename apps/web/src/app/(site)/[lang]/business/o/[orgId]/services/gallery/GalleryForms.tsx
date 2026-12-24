"use client";

import { useActionState, useState } from "react";
import type { Language } from "@beavent/i18n";
import {
  Field,
  FormMessage,
  buttonClass,
  dangerTextButtonClass,
  inputClass,
} from "@/components/business/ui";
import { translator } from "@/lib/i18n";
import { addPhoto, removePhoto, type GalleryState } from "./actions";

const TYPES = ["image/jpeg", "image/png"];
const MAX_BYTES = 10 * 1024 * 1024;

/** Choose a picture (shown as a preview), describe it in each language, add it. */
export function AddPhotoForm({
  language,
  orgId,
  sortOrder,
}: {
  language: Language;
  orgId: string;
  sortOrder: number;
}) {
  const t = translator(language);
  const [state, action, pending] = useActionState(
    addPhoto.bind(null, language, orgId, sortOrder),
    {} as GalleryState,
  );
  const [preview, setPreview] = useState<string>();
  const [problem, setProblem] = useState<string>();

  function choose(file: File | undefined) {
    if (preview) URL.revokeObjectURL(preview);
    setPreview(undefined);
    setProblem(undefined);
    if (!file) return;
    if (!TYPES.includes(file.type)) return setProblem(t("catalogue.gallery.wrongType"));
    if (file.size > MAX_BYTES) return setProblem(t("catalogue.gallery.tooLarge"));
    setPreview(URL.createObjectURL(file));
  }

  return (
    <form action={action} className="flex max-w-xl flex-col gap-4">
      <Field label={t("catalogue.gallery.choose")}>
        <input
          type="file"
          name="photo"
          accept="image/jpeg,image/png"
          onChange={(e) => choose(e.target.files?.[0])}
          className={inputClass}
        />
      </Field>
      {problem ? (
        <p role="alert" className="bv-type-body text-danger">
          {problem}
        </p>
      ) : null}
      {preview ? (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element -- a local preview of the chosen file */}
          <img
            src={preview}
            alt=""
            className="aspect-video w-full rounded-lg bg-surface object-cover"
          />
          <p className="bv-type-caption text-fg-muted">{t("catalogue.gallery.altHint")}</p>
          <Field label={t("catalogue.gallery.altEn")}>
            <input name="alt_en" maxLength={300} className={inputClass} />
          </Field>
          <Field label={t("catalogue.gallery.altAm")}>
            <input name="alt_am" maxLength={300} className={inputClass} />
          </Field>
        </>
      ) : null}
      <FormMessage error={state.error} done={state.done} />
      <button disabled={pending || !preview || Boolean(problem)} className={`self-start ${buttonClass}`}>
        {pending ? t("catalogue.gallery.uploading") : t("catalogue.gallery.upload")}
      </button>
    </form>
  );
}

export function RemovePhotoForm({
  language,
  orgId,
  itemId,
}: {
  language: Language;
  orgId: string;
  itemId: string;
}) {
  const t = translator(language);
  const [state, action, pending] = useActionState(
    removePhoto.bind(null, language, orgId, itemId),
    {} as GalleryState,
  );
  return (
    <form action={action} className="flex flex-col gap-1">
      <FormMessage error={state.error} />
      <button disabled={pending} className={`self-start ${dangerTextButtonClass}`}>
        {t("catalogue.common.remove")}
      </button>
    </form>
  );
}
