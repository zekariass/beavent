"use client";

import type { Schemas } from "@beavent/api-client";
import { createTranslator, type Language, type MessageKey } from "@beavent/i18n";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { StepUpFields, type Proof } from "@/components/business/StepUpFields";
import { formatPrice, inputClass } from "@/components/business/ui";
import { refundOrder } from "../actions";

/** Birr as typed to minor units; 0 for an empty or unreadable field. */
function minor(value: string): number {
  const n = Number(value.replace(/,/g, "").trim());
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0;
}

const choice = (on: boolean) =>
  `bv-type-label inline-flex min-h-11 items-center justify-center rounded-lg border px-4 focus-visible:outline-2 focus-visible:outline-focus ${
    on
      ? "border-primary bg-primary-subtle text-fg"
      : "border-border-strong text-fg hover:bg-surface"
  }`;

/**
 * Items or an amount, a reason and a note, and where the money goes. The total follows the choices; one primary action
 * gives it back and says what happens to each part (cash to hand over, credit added, the provider paying).
 */
export function RefundForm({
  language,
  orgId,
  refundable,
}: {
  language: Language;
  orgId: string;
  refundable: Schemas["Refundable"];
}) {
  const t = createTranslator(language);
  const router = useRouter();
  const money = (amount: number) => formatPrice(amount, refundable.currency, language);
  const [mode, setMode] = useState<"lines" | "amount">("lines");
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [restock, setRestock] = useState<Record<string, boolean>>({});
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState<"CUSTOMER_REQUEST" | "GOODWILL" | "ORDER_ADJUSTMENT">(
    "CUSTOMER_REQUEST",
  );
  const [note, setNote] = useState("");
  const [destination, setDestination] = useState<"ORIGINAL" | "CREDIT">("ORIGINAL");
  const [error, setError] = useState<string | null>(null);
  // A large refund asks for a fresh code: the same request (same key) is sent again with it.
  const [needsCode, setNeedsCode] = useState(false);
  const [proof, setProof] = useState<Proof | null>(null);
  const [result, setResult] = useState<Schemas["RefundResult"] | null>(null);
  const [pending, start] = useTransition();
  const key = useMemo(() => crypto.randomUUID(), []);

  // A sale with a series pass (the answer carries a note): its lines are given back whole, for what the answer says
  // they give back now (the dates still to come); part of the price is given as an amount instead.
  const wholeOnly = refundable.refundableNote != null;
  const chosen = refundable.lines.filter((l) => (quantities[l.id] ?? 0) > 0);
  const total =
    mode === "amount"
      ? Math.min(minor(amount), refundable.refundableMinor)
      : chosen.reduce((sum, l) => {
          const q = quantities[l.id] ?? 0;
          const leftQ = l.quantity - l.refundedQuantity;
          const leftM = l.totalMinor - l.refundedMinor;
          if (wholeOnly) return sum + Math.min(leftM, l.refundableMinor ?? leftM);
          return sum + (q === leftQ ? leftM : Math.floor((leftM * q) / leftQ));
        }, 0);
  const cashDue = refundable.drawerOpen || destination === "CREDIT";
  const ready = total > 0 && note.trim().length >= 3 && !pending && (!needsCode || proof !== null);

  const give = () =>
    start(async () => {
      setError(null);
      const r = await refundOrder(
        language,
        orgId,
        refundable.orderId,
        {
          lines:
            mode === "lines"
              ? chosen.map((l) => ({
                  lineId: l.id,
                  quantity: quantities[l.id] ?? 0,
                  restock: !!restock[l.id],
                }))
              : null,
          amountMinor: mode === "amount" ? minor(amount) : null,
          reason,
          note: note.trim(),
          destination,
          key,
        },
        needsCode && proof ? proof : undefined,
      );
      if (r.ok) {
        setResult(r.result);
        router.refresh();
      } else if (r.stepUp) {
        setNeedsCode(true);
        setError(r.message || null);
      } else {
        setNeedsCode(false);
        setError(r.message || t("refund.error"));
      }
    });

  if (result)
    return (
      <section className="flex max-w-xl flex-col gap-3">
        <p role="status" className="bv-type-title2">
          {t("refund.done", { amount: money(result.refundedMinor) })}
        </p>
        <ul className="divide-y divide-border border-y border-border">
          {result.feeBackMinor > 0 && (
            <li className="bv-type-body py-3">
              {t("refund.fee.back", { amount: money(result.feeBackMinor) })}
            </li>
          )}
          {result.given.map((g, i) => (
            <li key={i} className="flex justify-between gap-4 py-3">
              <span className="bv-type-body">
                {g.method === "CASH"
                  ? t("refund.cash", { amount: money(g.amountMinor) })
                  : g.method === "STORE_CREDIT"
                    ? t("refund.credit", { amount: money(g.amountMinor) })
                    : g.method === "GIFT_CARD"
                      ? t("refund.card", { amount: money(g.amountMinor) })
                      : t("refund.online", { amount: money(g.amountMinor) })}
              </span>
            </li>
          ))}
        </ul>
      </section>
    );

  if (refundable.refundableMinor <= 0)
    return (
      <p role="status" className="bv-type-body">
        {t("refund.nothing")}
      </p>
    );

  return (
    <div className="flex max-w-xl flex-col gap-6">
      <div role="group" className="flex flex-wrap gap-3">
        {(["lines", "amount"] as const).map((m) => (
          <button
            key={m}
            type="button"
            aria-pressed={mode === m}
            onClick={() => setMode(m)}
            className={choice(mode === m)}
          >
            {t(`refund.mode.${m}` as MessageKey)}
          </button>
        ))}
      </div>

      {mode === "lines" ? (
        <ul className="divide-y divide-border border-y border-border">
          {refundable.lines.map((l) => {
            const left = l.quantity - l.refundedQuantity;
            const q = quantities[l.id] ?? 0;
            const balance = l.totalMinor - l.refundedMinor;
            const now = Math.min(balance, l.refundableMinor ?? balance);
            return (
              <li key={l.id} className="flex flex-col gap-2 py-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 flex-col">
                    <span className="bv-type-body">{l.description}</span>
                    <span className="bv-type-caption text-fg-muted">
                      {wholeOnly
                        ? now < balance
                          ? t("refund.line.wholeLess", {
                              amount: money(now),
                              balance: money(balance),
                            })
                          : t("refund.line.whole", { amount: money(now) })
                        : t("refund.line.sub", {
                            amount: money(balance),
                            count: String(left),
                          })}
                    </span>
                  </div>
                  {wholeOnly ? (
                    left > 0 && now > 0 ? (
                      <label className="flex min-h-12 shrink-0 items-center gap-3">
                        <input
                          type="checkbox"
                          checked={q > 0}
                          onChange={(e) =>
                            setQuantities({ ...quantities, [l.id]: e.target.checked ? left : 0 })
                          }
                          className="size-5 accent-primary"
                        />
                        <span className="bv-type-label">{t("refund.line.giveWhole")}</span>
                      </label>
                    ) : null
                  ) : left > 0 ? (
                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        aria-label={`− ${l.description}`}
                        disabled={q === 0}
                        onClick={() => setQuantities({ ...quantities, [l.id]: q - 1 })}
                        className="bv-type-label inline-flex size-12 items-center justify-center rounded-lg border border-border-strong hover:bg-surface disabled:text-fg-subtle"
                      >
                        −
                      </button>
                      <span className="bv-type-body w-6 text-center tabular-nums">{q}</span>
                      <button
                        type="button"
                        aria-label={`+ ${l.description}`}
                        disabled={q >= left}
                        onClick={() => setQuantities({ ...quantities, [l.id]: q + 1 })}
                        className="bv-type-label inline-flex size-12 items-center justify-center rounded-lg border border-border-strong hover:bg-surface disabled:text-fg-subtle"
                      >
                        +
                      </button>
                    </div>
                  ) : null}
                </div>
                {l.product && q > 0 ? (
                  <label className="flex min-h-11 items-center gap-3">
                    <input
                      type="checkbox"
                      checked={!!restock[l.id]}
                      onChange={(e) => setRestock({ ...restock, [l.id]: e.target.checked })}
                      className="size-5 accent-primary"
                    />
                    <span className="bv-type-body">{t("refund.restock")}</span>
                  </label>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <label className="flex flex-col gap-2">
          <span className="bv-type-label">{t("refund.amount")}</span>
          <input
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className={inputClass}
          />
          {wholeOnly ? (
            <span className="bv-type-caption text-fg-muted">
              {t("refund.amount.upTo", { amount: money(refundable.refundableMinor) })}
            </span>
          ) : null}
        </label>
      )}

      <label className="flex flex-col gap-2">
        <span className="bv-type-label">{t("refund.reason")}</span>
        <select
          value={reason}
          onChange={(e) => setReason(e.target.value as typeof reason)}
          className={inputClass}
        >
          {(["CUSTOMER_REQUEST", "GOODWILL", "ORDER_ADJUSTMENT"] as const).map((r) => (
            <option key={r} value={r}>
              {t(`refund.reason.${r}` as MessageKey)}
            </option>
          ))}
        </select>
        {refundable.feesMinor > 0 && refundable.feeBackBps[reason] < 10_000 && (
          <span className="bv-type-caption text-fg-muted">
            {refundable.feeBackBps[reason] === 0
              ? t("refund.fee.kept", { amount: money(refundable.feesMinor) })
              : t("refund.fee.part", { percent: String(refundable.feeBackBps[reason] / 100) })}
          </span>
        )}
      </label>

      <label className="flex flex-col gap-2">
        <span className="bv-type-label">{t("refund.note")}</span>
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={300}
          className={inputClass}
        />
      </label>

      <fieldset className="flex flex-col gap-2">
        <legend className="bv-type-label pb-2">{t("refund.destination")}</legend>
        <div className="flex flex-wrap gap-3">
          {(["ORIGINAL", "CREDIT"] as const).map((d) => (
            <button
              key={d}
              type="button"
              aria-pressed={destination === d}
              disabled={d === "CREDIT" && !refundable.canCredit}
              onClick={() => setDestination(d)}
              className={`${choice(destination === d)} disabled:text-fg-subtle`}
            >
              {t(`refund.destination.${d}` as MessageKey)}
            </button>
          ))}
        </div>
        {!refundable.canCredit ? (
          <p className="bv-type-caption text-fg-muted">{t("refund.noClient")}</p>
        ) : null}
      </fieldset>

      {!cashDue ? (
        <p role="status" className="bv-type-body rounded-lg bg-warning-subtle px-4 py-3 text-fg">
          {t("refund.drawerClosed")}
        </p>
      ) : null}
      {needsCode ? (
        <div className="flex flex-col gap-3 border-s-4 border-primary ps-4">
          <StepUpFields
            language={language}
            why={t("refund.stepUp.why")}
            onProof={setProof}
            onCancel={() => {
              setNeedsCode(false);
              setProof(null);
              setError(null);
            }}
          />
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="bv-type-body rounded-lg bg-danger-subtle px-4 py-3 text-fg">
          {error}
        </p>
      ) : null}

      <button
        type="button"
        disabled={!ready}
        onClick={give}
        className="bv-type-label inline-flex min-h-12 items-center justify-center rounded-lg bg-brand-gradient px-5 text-on-gradient hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:bg-surface disabled:text-fg-subtle"
      >
        {needsCode
          ? t("refund.stepUp.give", { amount: money(total) })
          : t("refund.give", { amount: money(total) })}
      </button>
    </div>
  );
}
