"use client";

import type { Schemas } from "@beavent/api-client";
import { createTranslator, type Language, type MessageKey } from "@beavent/i18n";
import { useState, useTransition } from "react";
import { StepUpFields, type Proof } from "@/components/business/StepUpFields";
import { formatPrice, inputClass, toBirr } from "@/components/business/ui";
import { decideRefundRequest } from "./actions";

/** Birr as typed to minor units; 0 for an empty or unreadable field. */
function minor(value: string): number {
  const n = Number(value.replace(/,/g, "").trim());
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0;
}

/** A request that waits: who asked, what for and why, and the answer: approve (all or less) or decline with a reason. */
export function RequestRow({
  language,
  orgId,
  item,
}: {
  language: Language;
  orgId: string;
  item: Schemas["RefundRequestItem"];
}) {
  const t = createTranslator(language);
  const money = (amount: number) => formatPrice(amount, item.currency, language);
  const most = Math.min(item.requestedMinor, item.askableMinor);
  const [amount, setAmount] = useState(toBirr(most, item.currency));
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  // Approving a large amount asks for a fresh code: the same answer is sent again with it.
  const [needsCode, setNeedsCode] = useState(false);
  const [proof, setProof] = useState<Proof | null>(null);
  const [pending, start] = useTransition();
  const give = Math.min(minor(amount), most);

  const answer = (decision: "APPROVE" | "DECLINE") =>
    start(async () => {
      setError(null);
      if (decision === "DECLINE" && note.trim().length < 3) {
        setError(t("refundRequests.needNote"));
        return;
      }
      const r = await decideRefundRequest(
        language,
        orgId,
        item.id,
        decision,
        decision === "APPROVE" ? give : null,
        note,
        needsCode && proof ? proof : undefined,
      );
      if (r.ok) return;
      if (r.stepUp) {
        setNeedsCode(true);
        setError(r.message || null);
      } else {
        setNeedsCode(false);
        setError(r.message || t("refundRequests.error"));
      }
    });

  return (
    <li className="flex flex-col gap-3 px-3 py-4">
      <div className="flex flex-col gap-1">
        <span className="bv-type-body font-medium">
          {item.customerName ?? ""}
          {item.reference ? <span className="text-fg-muted"> · {item.reference}</span> : null}
        </span>
        <span className="bv-type-body">
          {t("refundRequests.asked", {
            amount: money(item.requestedMinor),
            reason: t(`refundRequest.reason.${item.reason}` as MessageKey),
          })}
        </span>
        <span className="bv-type-body text-fg-muted">{item.message}</span>
        <span className="bv-type-caption text-fg-muted">
          {t("refundRequests.left", { amount: money(item.askableMinor) })}
        </span>
      </div>
      <label className="flex max-w-xs flex-col gap-2">
        <span className="bv-type-label">{t("refundRequests.amount")}</span>
        <input
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          className={inputClass}
        />
      </label>
      <label className="flex max-w-xl flex-col gap-2">
        <span className="bv-type-label">{t("refundRequests.note")}</span>
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={300}
          className={inputClass}
        />
      </label>
      {needsCode ? (
        <div className="flex max-w-xl flex-col gap-3 border-s-4 border-primary ps-4">
          <StepUpFields
            language={language}
            why={t("refundRequests.stepUp.why")}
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
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          disabled={pending || give === 0 || (needsCode && proof === null)}
          onClick={() => answer("APPROVE")}
          className="bv-type-label inline-flex min-h-11 items-center justify-center rounded-lg bg-primary px-5 text-on-primary hover:bg-primary-pressed focus-visible:outline-2 focus-visible:outline-focus disabled:bg-surface disabled:text-fg-subtle"
        >
          {needsCode
            ? t("refundRequests.stepUp.approve", { amount: money(give) })
            : t("refundRequests.approve", { amount: money(give) })}
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={() => answer("DECLINE")}
          className="bv-type-label inline-flex min-h-11 items-center justify-center rounded-lg border border-border-strong px-5 text-fg hover:bg-surface focus-visible:outline-2 focus-visible:outline-focus disabled:text-fg-subtle"
        >
          {t("refundRequests.decline")}
        </button>
      </div>
    </li>
  );
}
