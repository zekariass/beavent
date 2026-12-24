"use client";

import type { Schemas } from "@beavent/api-client";
import type { Language } from "@beavent/i18n";
import { minorFromInput } from "@beavent/money";
import { useActionState, useState } from "react";
import { GuardedDialog, type GuardedState } from "@/components/business/GuardedDialog";
import {
  Field,
  FormMessage,
  Section,
  buttonClass,
  chipClass,
  dangerTextButtonClass,
  inputClass,
  radioClass,
  toBirr,
} from "@/components/business/ui";
import { translator } from "@/lib/i18n";
import { vendorFormat } from "@/lib/vendors-console/format";
import {
  savePackage,
  type VendorFormState,
} from "@/app/(site)/[lang]/business/o/[orgId]/vendors/actions";

type Pkg = Schemas["VendorPackage"];

/**
 * One package ("Classic buffet, Br 650 a guest"): a category, a name and a description in each language, per guest or one
 * price, the price (all in), the guest range and the hours when it is timed. Under the price it says how customers see it
 * (DD6: all in, nothing added at checkout). An existing package can be taken off the page; quotes already sent keep what
 * they said.
 */
export function PackageForm({
  language,
  orgId,
  categories,
  existing,
  archive,
}: {
  language: Language;
  orgId: string;
  categories: { code: string; label: string }[];
  existing?: Pkg;
  archive?: (form: FormData) => Promise<GuardedState>;
}) {
  const t = translator(language);
  const f = vendorFormat(language);
  const [state, action, pending] = useActionState(
    savePackage.bind(null, language, orgId, existing?.id ?? null),
    {} as VendorFormState,
  );
  const [pricing, setPricing] = useState<Pkg["pricing"]>(existing?.pricing ?? "PER_GUEST");
  const [price, setPrice] = useState(
    existing ? toBirr(existing.price.amountMinor, existing.price.currency) : "",
  );
  const typed = minorFromInput(price);
  const archived = existing?.status === "ARCHIVED";
  const rowClass = "flex min-h-14 cursor-pointer items-center justify-between gap-4 py-3";
  return (
    <div className="flex max-w-160 flex-col gap-8">
      <form action={action} className="flex flex-col gap-6">
        <Section title={t("vendorConsole.packages.category")}>
          <div className="divide-y divide-border border-y border-border">
            {categories.map((c, i) => (
              <label key={c.code} className={rowClass}>
                <span className="bv-type-body">{c.label}</span>
                <input
                  type="radio"
                  name="categoryCode"
                  value={c.code}
                  defaultChecked={existing ? existing.categoryCode === c.code : i === 0}
                  className={radioClass}
                />
              </label>
            ))}
          </div>
        </Section>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("vendorConsole.packages.nameEn")}>
            <input
              name="nameEn"
              lang="en"
              defaultValue={existing?.name.en ?? ""}
              maxLength={120}
              className={inputClass}
            />
          </Field>
          <Field label={t("vendorConsole.packages.nameAm")}>
            <input
              name="nameAm"
              lang="am"
              defaultValue={existing?.name.am ?? ""}
              maxLength={120}
              className={inputClass}
            />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("vendorConsole.packages.descEn")}>
            <textarea
              name="descEn"
              lang="en"
              rows={3}
              defaultValue={existing?.description?.en ?? ""}
              maxLength={500}
              className={inputClass}
            />
          </Field>
          <Field label={t("vendorConsole.packages.descAm")}>
            <textarea
              name="descAm"
              lang="am"
              rows={3}
              defaultValue={existing?.description?.am ?? ""}
              maxLength={500}
              className={inputClass}
            />
          </Field>
        </div>
        <fieldset className="flex flex-col gap-2">
          <legend className="bv-type-label mb-2">{t("vendorConsole.quote.pricing")}</legend>
          <div className="flex flex-wrap gap-2">
            {(["PER_GUEST", "FIXED"] as const).map((p) => (
              <label key={p} className={chipClass}>
                <input
                  type="radio"
                  name="pricing"
                  value={p}
                  checked={pricing === p}
                  onChange={() => setPricing(p)}
                  className="sr-only"
                />
                {t(`vendorConsole.pricing.${p}`)}
              </label>
            ))}
          </div>
        </fieldset>
        <Field
          label={t(
            pricing === "PER_GUEST"
              ? "vendorConsole.quote.priceGuest"
              : "vendorConsole.quote.priceEvent",
          )}
          hint={t("vendorConsole.packages.priceHelper")}
        >
          <input
            name="price"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            inputMode="decimal"
            className={`${inputClass} max-w-64`}
          />
        </Field>
        <p role="status" className="bv-type-body -mt-3 text-fg-muted">
          {typed && typed > 0
            ? t("vendorsConsole.packages.preview", {
                price: f.minor(typed, existing?.price.currency ?? "ETB"),
                unit: f.perUnit(pricing),
              })
            : t("vendorsConsole.packages.previewEmpty")}
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("vendorConsole.profile.minGuests")}>
            <input
              name="minGuests"
              defaultValue={existing?.minGuests ?? ""}
              inputMode="numeric"
              className={inputClass}
            />
          </Field>
          <Field label={t("vendorConsole.profile.maxGuests")}>
            <input
              name="maxGuests"
              defaultValue={existing?.maxGuests ?? ""}
              inputMode="numeric"
              className={inputClass}
            />
          </Field>
        </div>
        <Field
          label={t("vendorConsole.packages.hours")}
          hint={t("vendorConsole.packages.hoursHelper")}
        >
          <input
            name="hours"
            defaultValue={existing?.hours ?? ""}
            inputMode="numeric"
            className={`${inputClass} max-w-32`}
          />
        </Field>
        <FormMessage error={state.error} />
        <button disabled={pending} className={`${buttonClass} self-start`}>
          {t("vendorConsole.save")}
        </button>
      </form>
      {/* Its own form (a dialog), so it sits beside the package's form, not inside it. */}
      {existing && !archived && archive ? (
        <GuardedDialog
          language={language}
          trigger={t("vendorConsole.packages.archive")}
          triggerClassName={`${dangerTextButtonClass} self-start`}
          title={t("vendorConsole.packages.archiveTitle")}
          description={t("vendorConsole.packages.archiveBody")}
          submitLabel={t("vendorConsole.packages.archive")}
          tone="danger"
          run={archive}
        />
      ) : null}
    </div>
  );
}
