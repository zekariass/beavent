"use client";

import type { Schemas } from "@beavent/api-client";
import { createTranslator, type Language, type MessageKey } from "@beavent/i18n";
import { price } from "@beavent/venue";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { askForRefund, withdrawRefundRequest } from "@/lib/customer/actions";

const field =
  "min-h-12 w-full rounded-md border border-border-strong bg-surface-raised px-3 py-2 text-base text-fg outline-none focus:border-primary focus:ring-1 focus:ring-primary";
const primary =
  "bv-type-label inline-flex min-h-12 items-center justify-center rounded-md bg-brand-gradient px-5 text-on-gradient hover:brightness-110 focus-visible:outline-2 focus-visible:outline-focus disabled:bg-none disabled:bg-surface disabled:text-fg-subtle";
const secondary =
  "bv-type-label inline-flex min-h-12 items-center justify-center rounded-md border border-border-strong bg-surface-raised px-5 text-fg hover:bg-surface focus-visible:outline-2 focus-visible:outline-focus";

/** Birr as typed to minor units; 0 for an empty or unreadable field. */
function minor(value: string): number {
  const n = Number(value.replace(/,/g, "").trim());
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0;
}

/**
 * Asking the business for money back (plan 5.2): where the request stands (waiting, approved, declined with what the
 * business wrote), and, while something paid online can still be given back and no request waits, the form to ask.
 */
export function AskForRefund({
  language,
  appointmentId,
  business,
  state,
}: {
  language: Language;
  appointmentId: string;
  business: string;
  state: Schemas["MyRefundRequest"];
}) {
  const t = createTranslator(language);
  const router = useRouter();
  const money = (amount: number) => price(amount, state.currency, language);
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState<"SERVICE_PROBLEM" | "CHANGED_PLANS" | "OTHER">(
    "SERVICE_PROBLEM",
  );
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const latest = state.latest;

  const send = () =>
    start(async () => {
      setError(null);
      const asked = minor(amount);
      const r = await askForRefund(language, appointmentId, {
        amountMinor: asked > 0 ? asked : null,
        reason,
        message: message.trim(),
      });
      if (r.ok) {
        setOpen(false);
        router.refresh();
      } else setError(r.message || t("refundRequest.error"));
    });
  const withdraw = () =>
    start(async () => {
      await withdrawRefundRequest(language, appointmentId);
      router.refresh();
    });

  return (
    <section className="flex flex-col gap-3">
      {latest && latest.status === "PENDING" ? (
        <>
          <p role="status" className="bv-type-body rounded-lg bg-info-subtle px-4 py-3 text-fg">
            {t("refundRequest.pending", { amount: money(latest.requestedMinor), business })}
          </p>
          <button
            type="button"
            disabled={pending}
            onClick={withdraw}
            className={`${secondary} self-start`}
          >
            {t("refundRequest.withdraw")}
          </button>
        </>
      ) : null}
      {latest && (latest.status === "APPROVED" || latest.status === "DECLINED") ? (
        <div role="status" className="flex flex-col gap-1 rounded-lg bg-surface px-4 py-3">
          <p className="bv-type-body text-fg">
            {latest.status === "APPROVED"
              ? t("refundRequest.approved", {
                  amount: money(latest.approvedMinor ?? 0),
                  business,
                })
              : t("refundRequest.declined", { business })}
          </p>
          {latest.decisionNote ? (
            <p className="bv-type-caption text-fg-muted">
              {t("refundRequest.note", { note: latest.decisionNote })}
            </p>
          ) : null}
        </div>
      ) : null}

      {state.canAsk && !open ? (
        <button type="button" onClick={() => setOpen(true)} className={`${secondary} self-start`}>
          {t("refundRequest.ask")}
        </button>
      ) : null}
      {state.canAsk && open ? (
        <div className="flex flex-col gap-3 rounded-lg border border-border p-4">
          <h2 className="bv-type-title2 text-fg">{t("refundRequest.title")}</h2>
          <p className="bv-type-body text-fg">
            {t("refundRequest.intro", { amount: money(state.askableMinor), business })}
          </p>
          <label className="flex flex-col gap-2">
            <span className="bv-type-label">{t("refundRequest.amount")}</span>
            <input
              inputMode="decimal"
              value={amount}
              placeholder={String(state.askableMinor / 100)}
              onChange={(e) => setAmount(e.target.value)}
              className={field}
            />
          </label>
          <label className="flex flex-col gap-2">
            <span className="bv-type-label">{t("refundRequest.reason")}</span>
            <select
              value={reason}
              onChange={(e) => setReason(e.target.value as typeof reason)}
              className={field}
            >
              {(["SERVICE_PROBLEM", "CHANGED_PLANS", "OTHER"] as const).map((r) => (
                <option key={r} value={r}>
                  {t(`refundRequest.reason.${r}` as MessageKey)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-2">
            <span className="bv-type-label">{t("refundRequest.message")}</span>
            <textarea
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              rows={3}
              maxLength={500}
              className={field}
            />
          </label>
          {error ? (
            <p role="alert" className="bv-type-body rounded-lg bg-danger-subtle px-4 py-3 text-fg">
              {error}
            </p>
          ) : null}
          <button
            type="button"
            disabled={pending || message.trim().length < 3}
            onClick={send}
            className={primary}
          >
            {t("refundRequest.send")}
          </button>
        </div>
      ) : null}
    </section>
  );
}
