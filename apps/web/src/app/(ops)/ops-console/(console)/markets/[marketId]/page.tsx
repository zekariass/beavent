import Link from "next/link";
import { ConfirmPanel } from "@/components/ops/ConfirmPanel";
import { ActionDialog, ReasonField } from "@/components/ops/ActionDialog";
import { Empty, PageTitle, Pill } from "@/components/ops/ui";
import { Stamp } from "@/components/ops/Stamp";
import { adminPath } from "@/lib/admin-path";
import { adminT, confirmText } from "@/lib/ops/language";
import {
  DONE_KEYS,
  GATE_ASKS,
  GATE_NAMES,
  GATE_STATUS,
  MARKET_MOVES,
  MARKET_STATUS_KEYS,
} from "@/lib/ops/readiness";
import { hasStepUp, staffApi, unwrap } from "@/lib/ops/session";
import { changeMarketStatus, confirmGate, withdrawGate } from "./actions";

const MANAGE = "admin.markets.manage";

/** One market's activation checklist (plan 9.5) and its lifecycle: pilot, live, paused. */
export default async function MarketPage({
  params,
  searchParams,
}: PageProps<"/ops-console/markets/[marketId]">) {
  const { marketId } = await params;
  const { done } = (await searchParams) as { done?: string };
  const { language, t } = await adminT();
  const api = await staffApi();
  const me = unwrap(await api.GET("/v1/admin/me"));
  if (!me.permissions.includes(MANAGE)) {
    return (
      <>
        <PageTitle title={t("admin.readiness.title")} />
        <Empty>{t("admin.noAccess", { permission: MANAGE })}</Empty>
      </>
    );
  }
  const [readiness, markets, stepUp] = await Promise.all([
    api.GET("/v1/admin/markets/{marketId}/readiness", { params: { path: { marketId } } }),
    api.GET("/v1/admin/markets"),
    hasStepUp(),
  ]);
  const view = unwrap(readiness);
  const market = unwrap(markets).items.find((m) => m.id === marketId);
  const ready = view.overall === "READY";
  const moves = MARKET_MOVES[view.marketStatus] ?? [];
  const unmet = view.counts.notMet + view.counts.manual + view.counts.unknown;
  const doneKey = done ? DONE_KEYS[done] : undefined;
  return (
    <>
      <p className="mb-2 bv-type-body">
        <Link
          href={adminPath("/markets")}
          className="inline-flex min-h-12 items-center text-primary hover:underline"
        >
          {t("admin.readiness.back")}
        </Link>
      </p>
      <PageTitle
        title={`${market?.name ?? view.marketCode} · ${
          MARKET_STATUS_KEYS[view.marketStatus]
            ? t(MARKET_STATUS_KEYS[view.marketStatus]!)
            : view.marketStatus
        }`}
        subtitle={t("admin.readiness.progress", { met: view.counts.met, total: view.gates.length })}
      />
      {doneKey && (
        <p role="status" className="mb-6 max-w-xl rounded-lg bg-success-subtle p-4 bv-type-body">
          {t(doneKey)}
        </p>
      )}
      <p className="-mt-4 mb-6 bv-type-caption text-fg-muted">
        {t("admin.readiness.checkedAt")} <Stamp value={view.evaluatedAt} language={language} />
      </p>

      {!stepUp && <ConfirmPanel what="" text={confirmText(t, t("admin.readiness.stepUpWhat"))} />}

      <section aria-labelledby="gates" className="mb-10">
        <h2 id="gates" className="sr-only">
          {t("admin.readiness.gates")}
        </h2>
        <ul className="max-w-3xl divide-y divide-border border-b border-border">
          {view.gates.map((g) => {
            const status = GATE_STATUS[g.status] ?? GATE_STATUS.UNKNOWN!;
            const nameKey = GATE_NAMES[g.code];
            const askKey = GATE_ASKS[g.code];
            const canConfirm = stepUp && g.confirmable && g.status === "MANUAL";
            const canWithdraw = stepUp && g.confirmable && g.confirmation;
            return (
              <li
                key={g.code}
                className="flex flex-col items-start gap-2 py-4 sm:flex-row sm:gap-4"
              >
                <span className="shrink-0 pt-0.5 sm:w-40">
                  <Pill tone={status.tone}>{t(status.label)}</Pill>
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                  <h3 className="bv-type-body font-semibold">{nameKey ? t(nameKey) : g.code}</h3>
                  <p className="bv-type-caption text-fg-muted">{g.detail}</p>
                  {g.confirmable && g.status === "NOT_MET" && (
                    <p className="bv-type-caption text-fg-muted">{t("admin.readiness.fixFirst")}</p>
                  )}
                  <details className="group">
                    <summary className="bv-type-label inline-flex min-h-10 cursor-pointer items-center text-primary hover:underline">
                      {t("admin.readiness.details")}
                    </summary>
                    <dl className="grid gap-x-6 gap-y-1 pb-2 bv-type-caption text-fg-muted sm:grid-cols-[auto_1fr]">
                      <dt>{t("admin.readiness.evidence")}</dt>
                      <dd className="break-words">{g.evidence}</dd>
                      <dt>{t("admin.readiness.owner")}</dt>
                      <dd>{g.owner}</dd>
                      <dt>{t("admin.readiness.reference")}</dt>
                      <dd>{g.reference}</dd>
                      {g.confirmation && (
                        <>
                          <dt>{t("admin.readiness.confirmed")}</dt>
                          <dd>
                            <Stamp value={g.confirmation.checkedAt} language={language} />
                            <span className="block text-fg">{g.confirmation.note}</span>
                          </dd>
                        </>
                      )}
                    </dl>
                  </details>
                  {(canConfirm || canWithdraw) && (
                    <div className="flex flex-wrap gap-3">
                      {canConfirm && (
                        <ActionDialog
                          trigger={t("admin.readiness.confirmGate")}
                          title={t("admin.readiness.confirmTitle", {
                            gate: nameKey ? t(nameKey) : g.code,
                          })}
                          description={askKey ? t(askKey) : t("admin.readiness.confirmBody")}
                          submitLabel={t("admin.readiness.confirmSubmit")}
                          cancelLabel={t("admin.cancel")}
                          action={confirmGate.bind(null, marketId, g.code)}
                        >
                          <ReasonField
                            label={t("admin.readiness.noteLabel")}
                            hint={t("admin.readiness.noteHint")}
                            min={3}
                          />
                        </ActionDialog>
                      )}
                      {canWithdraw && (
                        <ActionDialog
                          trigger={t("admin.readiness.withdraw")}
                          title={t("admin.readiness.withdrawTitle", {
                            gate: nameKey ? t(nameKey) : g.code,
                          })}
                          description={t("admin.readiness.withdrawBody")}
                          submitLabel={t("admin.readiness.withdrawSubmit")}
                          cancelLabel={t("admin.cancel")}
                          tone="danger"
                          action={withdrawGate.bind(null, marketId, g.code)}
                        >
                          <ReasonField label={t("admin.readiness.withdrawReason")} min={3} />
                        </ActionDialog>
                      )}
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-labelledby="lifecycle" className="flex max-w-2xl flex-col gap-3">
        <h2 id="lifecycle" className="bv-type-title2">
          {t("admin.lifecycle.title")}
        </h2>
        <p className="flex flex-wrap items-center gap-3 bv-type-body">
          {t("admin.lifecycle.current")}
          <Pill
            tone={
              view.marketStatus === "LIVE"
                ? "green"
                : view.marketStatus === "RETIRED"
                  ? "red"
                  : "amber"
            }
          >
            {MARKET_STATUS_KEYS[view.marketStatus]
              ? t(MARKET_STATUS_KEYS[view.marketStatus]!)
              : view.marketStatus}
          </Pill>
          {market?.launchedAt && (
            <span className="text-fg-muted">
              {t("admin.lifecycle.launched")}{" "}
              <Stamp value={market.launchedAt} language={language} />
            </span>
          )}
        </p>
        {moves.length === 0 ? (
          <p className="bv-type-caption text-fg-muted">{t("admin.lifecycle.none")}</p>
        ) : !stepUp ? (
          <p className="bv-type-caption text-fg-muted">{t("admin.lifecycle.needsCode")}</p>
        ) : (
          <>
            {moves.includes("LIVE") && !ready && (
              <p className="bv-type-caption text-fg-muted">
                {t("admin.lifecycle.guard", { count: unmet })}
              </p>
            )}
            <div className="flex flex-wrap gap-3">
              {moves.map((target) => (
                <ActionDialog
                  key={target}
                  trigger={t(`admin.lifecycle.to.${target}` as const)}
                  title={t(`admin.lifecycle.title.${target}` as const)}
                  description={t(`admin.lifecycle.body.${target}` as const)}
                  submitLabel={t(`admin.lifecycle.submit.${target}` as const)}
                  cancelLabel={t("admin.cancel")}
                  tone={target === "PAUSED" ? "danger" : "primary"}
                  action={changeMarketStatus.bind(null, marketId, target)}
                >
                  <ReasonField
                    label={t("admin.lifecycle.reason")}
                    hint={t("admin.lifecycle.reasonHint")}
                  />
                </ActionDialog>
              ))}
            </div>
          </>
        )}
      </section>
    </>
  );
}
