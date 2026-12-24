"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import {
  CheckRows,
  ChipGroup,
  Field,
  FormMessage,
  Notice,
  Section,
  buttonClass,
  inputClass,
} from "@/components/business/ui";
import { createBusiness, type OnboardingState } from "./actions";

export interface Option {
  id: string;
  label: string;
}

type Does = "APPOINTMENTS" | "EVENTS" | "VENDOR";

export function OnboardingForm({
  language,
  categories,
  organizerCategoryId,
  vendorCategoryId,
  areas,
  labels,
}: {
  language: string;
  categories: Option[];
  organizerCategoryId: string;
  vendorCategoryId: string;
  areas: Option[];
  labels: Record<string, string>;
}) {
  const [state, action, pending] = useActionState(
    createBusiness.bind(null, language, organizerCategoryId, vendorCategoryId),
    {} as OnboardingState,
  );
  const [does, setDoes] = useState<Does[]>(["APPOINTMENTS"]);
  const appointments = does.includes("APPOINTMENTS");
  const premises = appointments || does.includes("VENDOR");

  if (state.done) {
    return (
      <div className="flex flex-col gap-6">
        <h2 className="bv-type-title1">{labels.nextTitle}</h2>
        <Notice>{labels.nextVendor}</Notice>
        <Notice>{labels.verifyNote}</Notice>
        <Link href={state.done.home} className={`${buttonClass} self-start`}>
          {labels.nextOpen}
        </Link>
      </div>
    );
  }
  return (
    <form action={action} className="flex flex-col gap-8">
      <CheckRows
        legend={labels.doesTitle!}
        hint={labels.doesHint}
        name="does"
        values={does}
        onChange={(value, checked) =>
          setDoes((now) =>
            checked ? [...now, value as Does] : now.filter((d) => d !== (value as Does)),
          )
        }
        options={[
          { value: "APPOINTMENTS", label: labels.appointments!, hint: labels.appointmentsHint },
          { value: "EVENTS", label: labels.events!, hint: labels.eventsHint },
          { value: "VENDOR", label: labels.vendor!, hint: labels.vendorHint },
        ]}
      />
      <Section title={labels.business!}>
        <Field label={labels.name!}>
          <input name="name" required minLength={2} maxLength={120} className={inputClass} />
        </Field>
        {appointments ? (
          <ChipGroup
            legend={labels.category!}
            name="categoryId"
            required
            defaultValue={categories[0]?.id}
            options={categories.map((c) => ({ value: c.id, label: c.label }))}
          />
        ) : null}
      </Section>
      <Section title={labels.legal!}>
        <Field label={labels.registeredName!}>
          <input name="registeredName" maxLength={200} className={inputClass} />
        </Field>
        <ChipGroup
          legend={labels.entityType!}
          name="entityType"
          defaultValue="SOLE_PROPRIETOR"
          options={[
            { value: "SOLE_PROPRIETOR", label: "Sole proprietor / ግለሰብ ነጋዴ" },
            { value: "PLC", label: "PLC / ኃ.የተ.የግ.ማ." },
            { value: "SHARE_COMPANY", label: "Share company / አክሲዮን ማህበር" },
            { value: "PARTNERSHIP", label: "Partnership / ሽርክና" },
          ]}
        />
        <ChipGroup
          legend={labels.taxRegime!}
          name="taxRegime"
          defaultValue="TOT"
          options={[
            { value: "TOT", label: "TOT / ተ.ሽ.ታ." },
            { value: "VAT", label: "VAT / ተ.እ.ታ." },
            { value: "PRESUMPTIVE", label: "Presumptive / ግምታዊ" },
          ]}
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={labels.tin!}>
            <input name="tin" inputMode="numeric" maxLength={30} className={inputClass} />
          </Field>
          <Field label={labels.vatNumber!}>
            <input name="vatNumber" maxLength={30} className={inputClass} />
          </Field>
        </div>
      </Section>
      {premises ? (
        <Section title={labels.location!}>
          {!appointments ? (
            <p className="bv-type-body text-fg-muted">{labels.locationVendor}</p>
          ) : null}
          <Field label={labels.locationName!}>
            <input name="locationName" maxLength={120} className={inputClass} />
          </Field>
          <Field label={labels.subCity!}>
            <select name="adminAreaId" required className={inputClass}>
              {areas.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label={labels.landmark!}>
            <input
              name="landmark"
              required
              maxLength={300}
              placeholder="…"
              className={inputClass}
            />
          </Field>
        </Section>
      ) : null}
      <p className="bv-type-caption text-fg-muted">{labels.verifyNote}</p>
      <FormMessage error={state.error ?? (does.length === 0 ? labels.doesRequired : undefined)} />
      <button disabled={pending || does.length === 0} className={`${buttonClass} self-start`}>
        {labels.submit}
      </button>
    </form>
  );
}
