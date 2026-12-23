"use client";

import { useActionState } from "react";
import {
  ChipGroup,
  Field,
  FormMessage,
  Section,
  buttonClass,
  inputClass,
} from "@/components/business/ui";
import { createBusiness, type OnboardingState } from "./actions";

export interface Option {
  id: string;
  label: string;
}

export function OnboardingForm({
  language,
  categories,
  areas,
  labels,
}: {
  language: string;
  categories: Option[];
  areas: Option[];
  labels: Record<string, string>;
}) {
  const [state, action, pending] = useActionState(
    createBusiness.bind(null, language),
    {} as OnboardingState,
  );
  return (
    <form action={action} className="flex flex-col gap-8">
      <Section title={labels.business!}>
        <Field label={labels.name!}>
          <input name="name" required minLength={2} maxLength={120} className={inputClass} />
        </Field>
        <ChipGroup
          legend={labels.category!}
          name="categoryId"
          required
          defaultValue={categories[0]?.id}
          options={categories.map((c) => ({ value: c.id, label: c.label }))}
        />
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
      <Section title={labels.location!}>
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
          <input name="landmark" required maxLength={300} placeholder="…" className={inputClass} />
        </Field>
      </Section>
      <FormMessage error={state.error} />
      <button disabled={pending} className={`${buttonClass} self-start`}>
        {labels.submit}
      </button>
    </form>
  );
}
