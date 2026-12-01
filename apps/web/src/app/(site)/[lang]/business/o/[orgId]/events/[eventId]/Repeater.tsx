"use client";

import { useState } from "react";
import { inputClass, secondaryButtonClass } from "@/components/business/ui";

export interface RepeaterField {
  key: string;
  label: string;
  /** `am` marks a field that holds Amharic text. */
  lang?: "am" | "en";
  long?: boolean;
  inputType?: string;
}

/**
 * A list of rows the person can add to and remove from; each field posts as `group.index.key` (the server action
 * reads them back in order). Rows left empty are ignored by the action.
 */
export function Repeater({
  group,
  title,
  fields,
  initial,
  addLabel,
  removeLabel,
}: {
  group: string;
  title: string;
  fields: RepeaterField[];
  initial: Record<string, string>[];
  addLabel: string;
  removeLabel: string;
}) {
  const [rows, setRows] = useState(() =>
    (initial.length ? initial : [{}]).map((values, i) => ({ id: i, values })),
  );
  const [next, setNext] = useState(rows.length);
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="bv-type-title2 mb-3">{title}</legend>
      {rows.map((row) => (
        <div key={row.id} className="flex flex-col gap-3 border-t border-border pt-3">
          {fields.map((f) => (
            <label key={f.key} className="flex flex-col gap-2">
              <span className="bv-type-label">{f.label}</span>
              {f.long ? (
                <textarea
                  name={`${group}.${row.id}.${f.key}`}
                  defaultValue={row.values[f.key]}
                  lang={f.lang}
                  rows={3}
                  maxLength={500}
                  className={inputClass}
                />
              ) : (
                <input
                  name={`${group}.${row.id}.${f.key}`}
                  type={f.inputType ?? "text"}
                  defaultValue={row.values[f.key]}
                  lang={f.lang}
                  maxLength={300}
                  className={inputClass}
                />
              )}
            </label>
          ))}
          <button
            type="button"
            onClick={() => setRows((r) => r.filter((x) => x.id !== row.id))}
            className={`self-start ${secondaryButtonClass}`}
          >
            {removeLabel}
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={() => {
          setRows((r) => [...r, { id: next, values: {} }]);
          setNext(next + 1);
        }}
        className={`self-start ${secondaryButtonClass}`}
      >
        {addLabel}
      </button>
    </fieldset>
  );
}
