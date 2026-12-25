"use client";

import type { Schemas } from "@beavent/api-client";
import type { Language } from "@beavent/i18n";
import { minorFromInput } from "@beavent/money";
import { VALID_DAYS, quoteBody, type QuoteDraft } from "@beavent/venue/vendors-console";
import { dualInline } from "@beavent/venue";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import {
  Field,
  FormMessage,
  Section,
  buttonClass,
  chipClass,
  inputClass,
  radioClass,
  toBirr,
} from "@/components/business/ui";
import { translator } from "@/lib/i18n";
import { vendorFormat } from "@/lib/vendors-console/format";
import {
  previewQuote,
  sendQuote,
  type QuotePreviewResult,
} from "@/app/(site)/[lang]/business/o/[orgId]/vendors/actions";

type Lead = Schemas["Lead"];
type Pkg = Schemas["VendorPackage"];

/** How long to wait after the last keystroke before asking the server what the quote comes to. */
const PREVIEW_DELAY_MS = 450;

const fromPackage = (p: Pkg, name: string): QuoteDraft => ({
  packageId: p.id,
  description: name,
  pricing: p.pricing,
  price: toBirr(p.price.amountMinor, p.price.currency),
  depositPercent: "",
  validDays: 7,
  note: "",
});

const custom = (): QuoteDraft => ({
  packageId: null,
  description: "",
  pricing: "PER_GUEST",
  price: "",
  depositPercent: "",
  validDays: 7,
  note: "",
});

/**
 * Send a quote (Figma V-09): a package (or a custom price), a note, the deposit and how long the quote is valid. The
 * amounts beside the form, "Customer pays", "Beavent fee" and "You get", are the server's own (the preview call, the same
 * pricing code as the order): the page never works out a fee. The free-cancellation day and when the rest is due follow
 * the business's settings; the preview says what the quote will say.
 */
export function QuoteForm({
  language,
  orgId,
  lead,
  packages,
  defaultDeposit,
  manage,
}: {
  language: Language;
  orgId: string;
  lead: Lead;
  packages: Pkg[];
  defaultDeposit: number | null;
  manage: boolean;
}) {
  const t = translator(language);
  const f = vendorFormat(language);
  const router = useRouter();
  const first = packages[0];
  const [draft, setDraft] = useState<QuoteDraft>(() =>
    first ? fromPackage(first, f.named(first.name)) : custom(),
  );
  const [isCustom, setIsCustom] = useState(!first);
  // What the server said the quote comes to, for the form as it was when asked (`key`).
  const [answer, setAnswer] = useState<{ key: string; result: QuotePreviewResult } | null>(null);
  const [sending, startSending] = useTransition();
  const [error, setError] = useState<string>();

  const body = quoteBody(draft, lead.guests);
  const bodyKey = JSON.stringify(body);
  // The preview follows the form: after a pause, ask the server what the quote would come to. An answer to an older
  // form is not shown (the amounts go back to loading until the new one arrives).
  useEffect(() => {
    if (!body) return;
    let current = true;
    const timer = setTimeout(() => {
      previewQuote(language, orgId, lead.id, body)
        .then((result) => {
          if (current) setAnswer({ key: bodyKey, result });
        })
        .catch(() => {
          if (current)
            setAnswer({ key: bodyKey, result: { ok: false, message: t("error.offline") } });
        });
    }, PREVIEW_DELAY_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `bodyKey` stands for `body`
  }, [bodyKey, language, orgId, lead.id]);

  const preview = !body
    ? ({ state: "idle" } as const)
    : answer?.key !== bodyKey
      ? ({ state: "loading" } as const)
      : answer.result.ok
        ? ({ state: "ready", data: answer.result.preview } as const)
        : ({ state: "failed", message: answer.result.message } as const);
  const ready = preview.state === "ready" ? preview.data : null;

  const set = (patch: Partial<QuoteDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const chosen = packages.find((p) => p.id === draft.packageId);
  const typed = minorFromInput(draft.price) ?? 0;
  const discount = chosen && typed > 0 && typed < chosen.price.amountMinor ? chosen : null;

  function send() {
    if (!body) return;
    setError(undefined);
    startSending(async () => {
      try {
        const r = await sendQuote(language, orgId, lead.id, body);
        if (r.ok)
          router.push(`/${language}/business/o/${orgId}/vendors/requests/${lead.id}?sent=1`);
        else setError(r.message);
      } catch {
        setError(t("error.offline"));
      }
    });
  }

  const rowClass = "flex min-h-14 cursor-pointer items-center justify-between gap-4 py-3";
  const amount = (label: string, value: string | null, strong?: boolean) => (
    <div className="flex min-h-12 items-center justify-between gap-4 py-2">
      <dt className="bv-type-body">{label}</dt>
      <dd className={`bv-type-body tabular-nums ${strong ? "font-semibold" : ""}`}>
        {value ?? (
          <span
            aria-hidden
            className="inline-block h-4 w-20 animate-pulse rounded bg-surface-pressed"
          />
        )}
      </dd>
    </div>
  );

  return (
    <div className="grid items-start gap-10 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) send();
        }}
        className="flex flex-col gap-6"
      >
        {lead.quote ? (
          <p className="bv-type-body rounded-lg bg-info-subtle px-4 py-3">
            {t("vendorConsole.quote.replaces", { total: f.money(lead.quote.total) })}
          </p>
        ) : null}

        <Section title={t("vendorConsole.quote.package")}>
          <div className="divide-y divide-border border-y border-border">
            {packages.map((p) => (
              <label key={p.id} className={rowClass}>
                <span className="flex flex-col">
                  <span className="bv-type-body">{f.named(p.name)}</span>
                  <span className="bv-type-caption text-fg-muted">
                    {f.money(p.price)} {f.perUnit(p.pricing)}
                  </span>
                </span>
                <input
                  type="radio"
                  name="package"
                  checked={!isCustom && draft.packageId === p.id}
                  onChange={() => {
                    setIsCustom(false);
                    setDraft((d) => ({
                      ...fromPackage(p, f.named(p.name)),
                      depositPercent: d.depositPercent,
                      validDays: d.validDays,
                      note: d.note,
                    }));
                  }}
                  className={radioClass}
                />
              </label>
            ))}
            <label className={rowClass}>
              <span className="flex flex-col">
                <span className="bv-type-body">{t("vendorConsole.quote.custom")}</span>
                <span className="bv-type-caption text-fg-muted">
                  {t("vendorConsole.quote.customHint")}
                </span>
              </span>
              <input
                type="radio"
                name="package"
                checked={isCustom}
                onChange={() => {
                  setIsCustom(true);
                  setDraft((d) => ({
                    ...custom(),
                    depositPercent: d.depositPercent,
                    validDays: d.validDays,
                    note: d.note,
                  }));
                }}
                className={radioClass}
              />
            </label>
          </div>
        </Section>

        {isCustom ? (
          <>
            <Field label={t("vendorConsole.quote.description")}>
              <input
                value={draft.description}
                onChange={(e) => set({ description: e.target.value })}
                maxLength={200}
                className={inputClass}
              />
            </Field>
            <fieldset className="flex flex-col gap-2">
              <legend className="bv-type-label mb-2">{t("vendorConsole.quote.pricing")}</legend>
              <div className="flex flex-wrap gap-2">
                {(["PER_GUEST", "FIXED"] as const).map((p) => (
                  <label key={p} className={chipClass}>
                    <input
                      type="radio"
                      name="pricing"
                      checked={draft.pricing === p}
                      onChange={() => set({ pricing: p })}
                      className="sr-only"
                    />
                    {t(`vendorConsole.pricing.${p}`)}
                  </label>
                ))}
              </div>
            </fieldset>
          </>
        ) : null}

        <Field
          label={t(
            draft.pricing === "PER_GUEST"
              ? "vendorConsole.quote.priceGuest"
              : "vendorConsole.quote.priceEvent",
          )}
          hint={
            discount
              ? t("vendorConsole.quote.discount", { price: f.money(discount.price) })
              : undefined
          }
        >
          <input
            value={draft.price}
            onChange={(e) => set({ price: e.target.value })}
            inputMode="decimal"
            className={`${inputClass} max-w-64`}
          />
        </Field>
        <Field label={t("vendorConsole.quote.note")}>
          <textarea
            value={draft.note}
            onChange={(e) => set({ note: e.target.value })}
            maxLength={1000}
            rows={3}
            className={inputClass}
          />
        </Field>
        <Field
          label={t("vendorConsole.quote.depositPercent")}
          hint={
            ready
              ? t("vendorConsole.quote.depositHelper", {
                  percent: ready.depositPercent,
                  amount: f.money(ready.deposit),
                })
              : t("vendorConsole.quote.depositDefault")
          }
        >
          <input
            value={draft.depositPercent}
            onChange={(e) => set({ depositPercent: e.target.value.replace(/\D/g, "").slice(0, 3) })}
            inputMode="numeric"
            placeholder={defaultDeposit ? String(defaultDeposit) : undefined}
            className={`${inputClass} max-w-32`}
          />
        </Field>
        <fieldset className="flex flex-col gap-2">
          <legend className="bv-type-label mb-2">{t("vendorConsole.quote.validFor")}</legend>
          <div className="flex flex-wrap gap-2">
            {VALID_DAYS.map((days) => (
              <label key={days} className={chipClass}>
                <input
                  type="radio"
                  name="validDays"
                  checked={draft.validDays === days}
                  onChange={() => set({ validDays: days })}
                  className="sr-only"
                />
                {t("vendorConsole.quote.days", { count: days })}
              </label>
            ))}
          </div>
          <p className="bv-type-caption text-fg-muted">
            {ready
              ? t("vendorConsole.quote.validUntil", {
                  date: dualInline(f.at(ready.validUntil, lead.timezone)),
                })
              : t("vendorConsole.quote.validHelper")}
          </p>
        </fieldset>
      </form>

      <aside
        aria-label={t("vendorsConsole.quote.amounts")}
        className="flex flex-col gap-3 lg:sticky lg:top-8"
      >
        <h2 className="bv-type-title2">{t("vendorsConsole.quote.amounts")}</h2>
        <div role="status" aria-live="polite">
          {preview.state === "failed" ? (
            <p role="alert" className="bv-type-body rounded-lg bg-danger-subtle px-4 py-3">
              {preview.message}
            </p>
          ) : null}
        </div>
        <dl className="divide-y divide-border border-y border-border">
          {amount(t("vendorConsole.quote.customerPays"), ready ? f.money(ready.total) : null, true)}
          {amount(t("vendorConsole.quote.fee"), ready ? `\u2212 ${f.money(ready.fee)}` : null)}
          {amount(t("vendorConsole.quote.youGet"), ready ? f.money(ready.youGet) : null, true)}
        </dl>
        {ready ? (
          <div className="flex flex-col gap-1">
            <p className="bv-type-caption text-fg-muted">
              {t("vendorConsole.quote.restDue", {
                amount: f.money(ready.balance),
                date: dualInline(f.day(ready.balanceDueOn)),
              })}
            </p>
            <p className="bv-type-caption text-fg-muted">
              {t("vendorConsole.quote.freeCancel", { date: dualInline(f.day(ready.freeCancelOn)) })}
            </p>
            {manage ? (
              <p className="bv-type-caption text-fg-muted">
                {t("vendorConsole.quote.defaultsHint")}
              </p>
            ) : null}
          </div>
        ) : null}
        <FormMessage error={error} />
        <button
          type="button"
          disabled={!ready || sending}
          onClick={send}
          className={`${buttonClass} self-start`}
        >
          {t("vendorConsole.quote.send")}
        </button>
      </aside>
    </div>
  );
}
