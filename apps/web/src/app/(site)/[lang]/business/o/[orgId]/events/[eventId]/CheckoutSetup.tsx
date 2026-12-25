"use client";

import { DateInput, TimeInput } from "@/components/business/DateTimeInputs";
import { useActionState, useState } from "react";
import type { Language } from "@beavent/i18n";
import {
  buttonClass,
  Field,
  FormMessage,
  inputClass,
  secondaryButtonClass,
} from "@/components/business/ui";
import { translator } from "@/lib/i18n";
import { saveAccessCode, saveExtra, saveQuestion, type EventState } from "../actions";

const idle: EventState = {};

export interface QuestionInitial {
  labelEn: string;
  labelAm: string;
  scope: "ORDER" | "ATTENDEE";
  kind: "TEXT" | "CHOICE";
  required: boolean;
  choices: { key?: string; en: string; am: string }[];
  /** Buyers have already answered it: its kind and scope stay. */
  answered: boolean;
}

/** One question the organizer asks buyers: the words, whether it is asked per order or per ticket, and the answers. */
export function QuestionForm({
  language,
  orgId,
  eventId,
  questionId,
  initial,
}: {
  language: Language;
  orgId: string;
  eventId: string;
  questionId: string | null;
  initial: QuestionInitial;
}) {
  const t = translator(language);
  const [state, action, pending] = useActionState(
    saveQuestion.bind(null, language, orgId, eventId, questionId),
    idle,
  );
  const [kind, setKind] = useState(initial.kind);
  const [rows, setRows] = useState(() =>
    (initial.choices.length >= 2
      ? initial.choices
      : [...initial.choices, { en: "", am: "" }, { en: "", am: "" }]
    )
      .slice(0, 20)
      .map((c, id) => ({ id, ...c })),
  );
  const [next, setNext] = useState(rows.length);
  return (
    <form action={action} className="flex max-w-2xl flex-col gap-5">
      <Field label={t("events.questions.labelEn")}>
        <input
          name="label.en"
          maxLength={200}
          defaultValue={initial.labelEn}
          className={inputClass}
        />
      </Field>
      <Field label={t("events.questions.labelAm")}>
        <input
          name="label.am"
          lang="am"
          maxLength={200}
          defaultValue={initial.labelAm}
          className={inputClass}
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("events.questions.scope")} hint={t("events.questions.scopeHint")}>
          <select
            name="scope"
            defaultValue={initial.scope}
            disabled={initial.answered}
            className={inputClass}
          >
            <option value="ORDER">{t("events.questions.scope.ORDER")}</option>
            <option value="ATTENDEE">{t("events.questions.scope.ATTENDEE")}</option>
          </select>
          {initial.answered ? <input type="hidden" name="scope" value={initial.scope} /> : null}
        </Field>
        <Field label={t("events.questions.kind")}>
          <select
            name="kind"
            value={kind}
            disabled={initial.answered}
            onChange={(e) => setKind(e.target.value === "CHOICE" ? "CHOICE" : "TEXT")}
            className={inputClass}
          >
            <option value="TEXT">{t("events.questions.kind.TEXT")}</option>
            <option value="CHOICE">{t("events.questions.kind.CHOICE")}</option>
          </select>
          {initial.answered ? <input type="hidden" name="kind" value={initial.kind} /> : null}
        </Field>
      </div>
      {kind === "CHOICE" ? (
        <fieldset className="flex flex-col gap-3">
          <legend className="bv-type-title2 mb-1">{t("events.questions.choices")}</legend>
          <p className="bv-type-caption text-fg-muted">{t("events.questions.choicesHint")}</p>
          {rows.map((row, i) => (
            <div key={row.id} className="flex flex-col gap-3 border-t border-border pt-3">
              {row.key ? (
                <input type="hidden" name={`choice.${row.id}.key`} value={row.key} />
              ) : null}
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={t("events.questions.choiceEn", { n: i + 1 })}>
                  <input
                    name={`choice.${row.id}.label.en`}
                    maxLength={100}
                    defaultValue={row.en}
                    className={inputClass}
                  />
                </Field>
                <Field label={t("events.questions.choiceAm", { n: i + 1 })}>
                  <input
                    name={`choice.${row.id}.label.am`}
                    lang="am"
                    maxLength={100}
                    defaultValue={row.am}
                    className={inputClass}
                  />
                </Field>
              </div>
              {rows.length > 2 ? (
                <button
                  type="button"
                  onClick={() => setRows((r) => r.filter((x) => x.id !== row.id))}
                  className={`self-start ${secondaryButtonClass}`}
                >
                  {t("events.questions.removeChoice")}
                </button>
              ) : null}
            </div>
          ))}
          {rows.length < 20 ? (
            <button
              type="button"
              onClick={() => {
                setRows((r) => [...r, { id: next, en: "", am: "" }]);
                setNext(next + 1);
              }}
              className={`self-start ${secondaryButtonClass}`}
            >
              {t("events.questions.addChoice")}
            </button>
          ) : null}
        </fieldset>
      ) : null}
      <label className="flex min-h-11 items-center gap-3">
        <input
          type="checkbox"
          name="required"
          defaultChecked={initial.required}
          className="size-5 accent-primary"
        />
        <span className="bv-type-body">{t("events.questions.required")}</span>
      </label>
      <FormMessage error={state.error} done={state.done} />
      <button disabled={pending} className={`self-start ${buttonClass}`}>
        {t("portal.events.save")}
      </button>
    </form>
  );
}

export interface CodeInitial {
  code: string;
  label: string;
  maxUses: string;
  fromDate: string;
  fromTime: string;
  untilDate: string;
  untilTime: string;
  status: "ACTIVE" | "DISABLED";
  ticketTypeIds: string[];
  /** Orders already used it: it cannot be renamed. */
  used: boolean;
}

/** An access code: what it is typed as, which hidden tickets it shows, how often it can be used and until when. */
export function AccessCodeForm({
  language,
  orgId,
  eventId,
  codeId,
  initial,
  hiddenTypes,
}: {
  language: Language;
  orgId: string;
  eventId: string;
  codeId: string | null;
  initial: CodeInitial;
  /** The event's hidden ticket types: the only ones a code can unlock. */
  hiddenTypes: { id: string; label: string }[];
}) {
  const t = translator(language);
  const [state, action, pending] = useActionState(
    saveAccessCode.bind(null, language, orgId, eventId, codeId),
    idle,
  );
  return (
    <form action={action} className="flex max-w-2xl flex-col gap-5">
      <Field label={t("events.codes.code")} hint={t("events.codes.codeHint")}>
        <input
          name="code"
          required
          minLength={3}
          maxLength={32}
          pattern="[A-Za-z0-9][A-Za-z0-9_\-]{2,31}"
          autoCapitalize="characters"
          autoComplete="off"
          spellCheck={false}
          readOnly={initial.used}
          defaultValue={initial.code}
          className={`${inputClass} bv-numeric`}
        />
      </Field>
      <Field label={t("events.codes.label")}>
        <input name="label" maxLength={80} defaultValue={initial.label} className={inputClass} />
      </Field>
      <fieldset className="flex flex-col gap-1">
        <legend className="bv-type-label mb-1">{t("events.codes.unlocks")}</legend>
        {hiddenTypes.map((x) => (
          <label key={x.id} className="flex min-h-11 items-center gap-3">
            <input
              type="checkbox"
              name="ticketTypeIds"
              value={x.id}
              defaultChecked={initial.ticketTypeIds.includes(x.id)}
              className="size-5 accent-primary"
            />
            <span className="bv-type-body">{x.label}</span>
          </label>
        ))}
      </fieldset>
      <Field label={t("events.codes.maxUses")} hint={t("events.codes.maxUsesHint")}>
        <input
          name="maxUses"
          type="number"
          min={1}
          defaultValue={initial.maxUses}
          className={inputClass}
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("events.codes.from")}>
          <DateInput
            language={language}
            name="fromDate"
            defaultValue={initial.fromDate}
            className={inputClass}
          />
        </Field>
        <Field label={t("events.codes.fromTime")}>
          <TimeInput
            language={language}
            name="fromTime"
            defaultValue={initial.fromTime}
            className={inputClass}
          />
        </Field>
        <Field label={t("events.codes.until")}>
          <DateInput
            language={language}
            name="untilDate"
            defaultValue={initial.untilDate}
            className={inputClass}
          />
        </Field>
        <Field label={t("events.codes.untilTime")}>
          <TimeInput
            language={language}
            name="untilTime"
            defaultValue={initial.untilTime}
            className={inputClass}
          />
        </Field>
      </div>
      <Field label={t("events.codes.state")}>
        <select name="status" defaultValue={initial.status} className={inputClass}>
          <option value="ACTIVE">{t("events.codes.status.ACTIVE")}</option>
          <option value="DISABLED">{t("events.codes.status.DISABLED")}</option>
        </select>
      </Field>
      <FormMessage error={state.error} done={state.done} />
      <button disabled={pending} className={`self-start ${buttonClass}`}>
        {t("portal.events.save")}
      </button>
    </form>
  );
}

export interface ExtraInitial {
  nameEn: string;
  nameAm: string;
  descriptionEn: string;
  descriptionAm: string;
  pickupEn: string;
  pickupAm: string;
  price: string;
  quantity: string;
  maxPerOrder: string;
  status: "ACTIVE" | "PAUSED" | "ARCHIVED";
}

/** An add-on bought with the tickets and collected at the event: its words, price, stock and where to get it. */
export function ExtraForm({
  language,
  orgId,
  eventId,
  extraId,
  currency,
  initial,
}: {
  language: Language;
  orgId: string;
  eventId: string;
  extraId: string | null;
  currency: string;
  initial: ExtraInitial;
}) {
  const t = translator(language);
  const [state, action, pending] = useActionState(
    saveExtra.bind(null, language, orgId, eventId, extraId, currency),
    idle,
  );
  return (
    <form action={action} className="flex max-w-2xl flex-col gap-5">
      <Field label={t("events.extras.nameEn")}>
        <input
          name="name.en"
          maxLength={120}
          defaultValue={initial.nameEn}
          className={inputClass}
        />
      </Field>
      <Field label={t("events.extras.nameAm")}>
        <input
          name="name.am"
          lang="am"
          maxLength={120}
          defaultValue={initial.nameAm}
          className={inputClass}
        />
      </Field>
      <Field label={t("events.extras.descEn")}>
        <textarea
          name="description.en"
          rows={2}
          maxLength={500}
          defaultValue={initial.descriptionEn}
          className={inputClass}
        />
      </Field>
      <Field label={t("events.extras.descAm")}>
        <textarea
          name="description.am"
          lang="am"
          rows={2}
          maxLength={500}
          defaultValue={initial.descriptionAm}
          className={inputClass}
        />
      </Field>
      <Field label={t("events.extras.pickupEn")} hint={t("events.extras.pickupHint")}>
        <input
          name="pickupNote.en"
          maxLength={300}
          defaultValue={initial.pickupEn}
          className={inputClass}
        />
      </Field>
      <Field label={t("events.extras.pickupAm")}>
        <input
          name="pickupNote.am"
          lang="am"
          maxLength={300}
          defaultValue={initial.pickupAm}
          className={inputClass}
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label={t("events.extras.price")}>
          <input
            name="price"
            inputMode="decimal"
            required
            defaultValue={initial.price}
            className={inputClass}
          />
        </Field>
        <Field label={t("events.extras.quantity")} hint={t("events.extras.quantityHint")}>
          <input
            name="quantity"
            type="number"
            min={0}
            defaultValue={initial.quantity}
            className={inputClass}
          />
        </Field>
        <Field label={t("events.extras.maxPerOrder")}>
          <input
            name="maxPerOrder"
            type="number"
            min={1}
            max={100}
            defaultValue={initial.maxPerOrder}
            className={inputClass}
          />
        </Field>
      </div>
      <Field label={t("events.extras.state")}>
        <select name="status" defaultValue={initial.status} className={inputClass}>
          <option value="ACTIVE">{t("events.extras.status.ACTIVE")}</option>
          <option value="PAUSED">{t("events.extras.status.PAUSED")}</option>
          <option value="ARCHIVED">{t("events.extras.status.ARCHIVED")}</option>
        </select>
      </Field>
      <FormMessage error={state.error} done={state.done} />
      <button disabled={pending} className={`self-start ${buttonClass}`}>
        {t("portal.events.save")}
      </button>
    </form>
  );
}
