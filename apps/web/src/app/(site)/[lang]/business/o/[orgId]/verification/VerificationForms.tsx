"use client";

import type { Schemas } from "@beavent/api-client";
import type { Language } from "@beavent/i18n";
import { useActionState, useState } from "react";
import {
  Field,
  FormMessage,
  buttonClass,
  inputClass,
  secondaryButtonClass,
  secondaryButtonLargeClass,
} from "@/components/business/ui";
import { translator } from "@/lib/i18n";
import { DateInput } from "@/components/business/DateTimeInputs";
import { saveBusinessDetails, submitDocuments, type VerificationState } from "./actions";

const idle: VerificationState = {};
const TYPES = ["application/pdf", "image/jpeg", "image/png"];
const MAX_BYTES = 15 * 1024 * 1024;
const MAX_ROWS = 8;

export const BUSINESS_DOCUMENTS = [
  "TRADE_LICENSE",
  "TIN_CERTIFICATE",
  "VAT_CERTIFICATE",
  "MEMORANDUM_OF_ASSOCIATION",
  "VENUE_PERMIT",
  "PROFESSIONAL_LICENSE",
  "BANK_LETTER",
] as const;
export const OWNER_DOCUMENTS = ["FAYDA_ID", "NATIONAL_ID", "KEBELE_ID", "PASSPORT"] as const;

/** The registration details of the business (the legal entity): added once, then changed. */
export function BusinessDetailsForm({
  language,
  orgId,
  entity,
  secondary = false,
}: {
  language: Language;
  orgId: string;
  entity: Schemas["LegalEntity"] | null;
  /** Sending documents is the screen's main action when that form is shown. */
  secondary?: boolean;
}) {
  const t = translator(language);
  const [state, action, pending] = useActionState(
    saveBusinessDetails.bind(null, language, orgId, entity),
    idle,
  );
  const [regime, setRegime] = useState<string>(entity?.taxRegime ?? "TOT");
  return (
    <form action={action} className="flex max-w-xl flex-col gap-4">
      <Field label={t("verification.details.registeredName")}>
        <input
          name="registeredName"
          required
          minLength={2}
          maxLength={200}
          defaultValue={entity?.registeredName ?? ""}
          className={inputClass}
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("verification.details.entityType")}>
          <select
            name="entityType"
            defaultValue={entity?.entityType ?? "SOLE_PROPRIETOR"}
            className={inputClass}
          >
            {(
              [
                "SOLE_PROPRIETOR",
                "PLC",
                "SHARE_COMPANY",
                "PARTNERSHIP",
                "NGO",
                "INDIVIDUAL",
                "OTHER",
              ] as const
            ).map((v) => (
              <option key={v} value={v}>
                {t(`verification.entity.${v}`)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("verification.details.taxRegime")}>
          <select
            name="taxRegime"
            value={regime}
            onChange={(e) => setRegime(e.target.value)}
            className={inputClass}
          >
            {(["TOT", "VAT", "PRESUMPTIVE", "EXEMPT"] as const).map((v) => (
              <option key={v} value={v}>
                {t(`verification.regime.${v}`)}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("verification.details.tin")}>
          <input
            name="tin"
            inputMode="numeric"
            maxLength={30}
            defaultValue={entity?.tin ?? ""}
            className={inputClass}
          />
        </Field>
        <Field label={t("verification.details.licence")}>
          <input
            name="tradeLicenseNumber"
            maxLength={60}
            defaultValue={entity?.tradeLicenseNumber ?? ""}
            className={inputClass}
          />
        </Field>
      </div>
      {regime === "VAT" ? (
        <Field label={t("verification.details.vat")} hint={t("verification.details.vatHint")}>
          <input
            name="vatNumber"
            required
            maxLength={30}
            defaultValue={entity?.vatNumber ?? ""}
            className={inputClass}
          />
        </Field>
      ) : null}
      {entity?.verificationStatus === "VERIFIED" ? (
        <p className="bv-type-caption text-fg-muted">{t("verification.details.resetHint")}</p>
      ) : null}
      <FormMessage error={state.error} done={state.done} />
      <button
        disabled={pending}
        className={`self-start ${secondary ? secondaryButtonLargeClass : buttonClass}`}
      >
        {pending ? t("verification.saving") : t("verification.details.save")}
      </button>
    </form>
  );
}

/**
 * The documents of one verification: a row for each (what it is, the file, when it runs out), added and removed
 * freely. Files are checked here for type and size before anything is sent.
 */
export function DocumentsForm({
  language,
  orgId,
  subject,
  legalEntityId,
  types,
  secondary = false,
}: {
  language: Language;
  orgId: string;
  subject: "ORGANIZATION_KYB" | "OWNER_KYC";
  legalEntityId: string | null;
  types: readonly string[];
  /** Set when another form on the screen holds its one main action. */
  secondary?: boolean;
}) {
  const t = translator(language);
  const [state, action, pending] = useActionState(
    submitDocuments.bind(null, language, orgId, subject, legalEntityId),
    idle,
  );
  const [rows, setRows] = useState<number[]>(() => types.slice(0, 2).map((_, i) => i));
  const [next, setNext] = useState(2);
  const [problems, setProblems] = useState<Record<number, string>>({});

  function check(id: number, file: File | undefined) {
    const problem = !file
      ? undefined
      : !TYPES.includes(file.type)
        ? t("verification.docs.wrongType")
        : file.size > MAX_BYTES
          ? t("verification.docs.tooLarge")
          : undefined;
    setProblems((p) => {
      const copy = { ...p };
      if (problem) copy[id] = problem;
      else delete copy[id];
      return copy;
    });
  }

  return (
    <form action={action} className="flex max-w-xl flex-col gap-4">
      <ul className="divide-y divide-border border-y border-border">
        {rows.map((id, index) => (
          <li key={id} className="flex flex-col gap-3 py-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t("verification.docs.type")}>
                <select
                  name="docType"
                  defaultValue={types[index] ?? types[0]}
                  className={inputClass}
                >
                  {types.map((v) => (
                    <option key={v} value={v}>
                      {t(`verification.doc.${v}` as "verification.doc.TRADE_LICENSE")}
                    </option>
                  ))}
                </select>
              </Field>
              <Field
                label={t("verification.docs.expires")}
                hint={t("verification.docs.expiresHint")}
              >
                <DateInput language={language} name="expiresOn" className={inputClass} />
              </Field>
            </div>
            <Field label={t("verification.docs.file")} hint={t("verification.docs.fileHint")}>
              <input
                type="file"
                name="file"
                accept="application/pdf,image/jpeg,image/png"
                aria-invalid={problems[id] ? true : undefined}
                onChange={(e) => check(id, e.target.files?.[0])}
                className={inputClass}
              />
            </Field>
            {problems[id] ? (
              <p role="alert" className="bv-type-label text-danger">
                {problems[id]}
              </p>
            ) : null}
            {rows.length > 1 ? (
              <button
                type="button"
                onClick={() => {
                  setRows(rows.filter((r) => r !== id));
                  check(id, undefined);
                }}
                className={`self-start ${secondaryButtonClass}`}
              >
                {t("verification.docs.remove")}
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {rows.length < MAX_ROWS ? (
        <button
          type="button"
          onClick={() => {
            setRows([...rows, next]);
            setNext(next + 1);
          }}
          className={`self-start ${secondaryButtonClass}`}
        >
          {t("verification.docs.add")}
        </button>
      ) : null}
      <FormMessage error={state.error} done={state.done} />
      <button
        disabled={pending || Object.keys(problems).length > 0}
        className={`self-start ${secondary ? secondaryButtonLargeClass : buttonClass}`}
      >
        {pending ? t("verification.docs.sending") : t("verification.docs.send")}
      </button>
    </form>
  );
}
