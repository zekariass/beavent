import type { Schemas } from "@beavent/api-client";
import { defaultDisplayPreferences, formatDualDate } from "@beavent/calendar";
import type { MessageKey } from "@beavent/i18n";
import { calendarLanguage } from "@beavent/venue";
import { Section, listClass } from "@/components/business/ui";
import { portalApi, unwrap } from "@/lib/business/session";
import { routeLanguage, translator } from "@/lib/i18n";
import {
  BUSINESS_DOCUMENTS,
  BusinessDetailsForm,
  DocumentsForm,
  OWNER_DOCUMENTS,
} from "./VerificationForms";

type Case = Schemas["VerificationCase"];
const OPEN = ["OPEN", "IN_REVIEW", "AWAITING_INFO"];

/**
 * Business verification (KYB) and the owner's identity: the registration details, the documents, and where each
 * check stands, with the reviewer's reason when something is needed or refused. Online payments wait for it.
 */
export default async function VerificationPage({
  params,
}: PageProps<"/[lang]/business/o/[orgId]/verification">) {
  const { lang, orgId } = await params;
  const language = routeLanguage(lang);
  const t = translator(language);
  const api = await portalApi(language);
  const [org, entities, cases] = await Promise.all([
    api.GET("/v1/orgs/{orgId}", { params: { path: { orgId } } }).then(unwrap),
    api.GET("/v1/orgs/{orgId}/legal-entities", { params: { path: { orgId } } }).then(unwrap),
    api.GET("/v1/orgs/{orgId}/verification-cases", { params: { path: { orgId } } }).then(unwrap),
  ]);
  const entity = entities.items.find((e) => e.isDefault) ?? entities.items[0] ?? null;
  const prefs = defaultDisplayPreferences(calendarLanguage(language), "Africa/Addis_Ababa");
  const date = (iso: string) => formatDualDate(new Date(iso), prefs, { year: true }).primary;
  const kyb = cases.items.filter((c) => c.subject === "ORGANIZATION_KYB");
  const owner = cases.items.filter((c) => c.subject === "OWNER_KYC");
  const kybOpen = kyb.some((c) => OPEN.includes(c.status));
  const ownerOpen = owner.some((c) => OPEN.includes(c.status));
  const status = org.verificationStatus;

  return (
    <>
      <h1 className="bv-type-display text-balance">{t("verification.title")}</h1>
      <p className="bv-type-body max-w-2xl text-fg-muted">{t("verification.intro")}</p>

      <p role="status" className="bv-type-body max-w-2xl">
        <span className="bv-type-label">{t("verification.status.label")}: </span>
        {t(
          (["VERIFIED", "PENDING", "REJECTED"].includes(status)
            ? `verification.org.${status}`
            : "verification.org.UNVERIFIED") as MessageKey,
        )}
      </p>

      {cases.items.length > 0 ? (
        <Section title={t("verification.cases.title")}>
          <ul className="flex flex-col gap-8">
            {cases.items.map((c) => (
              <li key={c.id}>
                <CaseTimeline c={c} t={t} date={date} />
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      <Section title={t("verification.details.title")}>
        <p className="bv-type-body max-w-2xl text-fg-muted">{t("verification.details.intro")}</p>
        <BusinessDetailsForm language={language} orgId={orgId} entity={entity} />
      </Section>

      <Section title={t("verification.docs.title")}>
        {!entity ? (
          <p className="bv-type-body text-fg-muted">{t("verification.docs.needDetails")}</p>
        ) : kybOpen ? (
          <p className="bv-type-body text-fg-muted">{t("verification.docs.open")}</p>
        ) : status === "VERIFIED" && kyb.some((c) => c.status === "APPROVED") ? (
          <p className="bv-type-body text-fg-muted">{t("verification.docs.done")}</p>
        ) : (
          <>
            <p className="bv-type-body max-w-2xl text-fg-muted">{t("verification.docs.intro")}</p>
            <DocumentsForm
              language={language}
              orgId={orgId}
              subject="ORGANIZATION_KYB"
              legalEntityId={entity.id}
              types={BUSINESS_DOCUMENTS}
            />
          </>
        )}
      </Section>

      <Section title={t("verification.owner.title")}>
        {ownerOpen ? (
          <p className="bv-type-body text-fg-muted">{t("verification.docs.open")}</p>
        ) : owner.some((c) => c.status === "APPROVED") ? (
          <p className="bv-type-body text-fg-muted">{t("verification.docs.done")}</p>
        ) : (
          <>
            <p className="bv-type-body max-w-2xl text-fg-muted">{t("verification.owner.intro")}</p>
            <DocumentsForm
              language={language}
              orgId={orgId}
              subject="OWNER_KYC"
              legalEntityId={null}
              types={OWNER_DOCUMENTS}
            />
          </>
        )}
      </Section>
    </>
  );
}

type Step = { key: string; title: string; state: "done" | "current" | "next"; note?: string };

/** The steps of one case: submitted, in review, then the outcome; the reviewer's reason sits on the outcome. */
function CaseTimeline({
  c,
  t,
  date,
}: {
  c: Case;
  t: ReturnType<typeof translator>;
  date: (iso: string) => string;
}) {
  const decided = c.decidedAt ? date(c.decidedAt) : undefined;
  const steps: Step[] = [
    {
      key: "submitted",
      title: t("verification.step.submitted"),
      state: "done",
      note: date(c.createdAt),
    },
  ];
  switch (c.status) {
    case "OPEN":
      steps.push(
        {
          key: "review",
          title: t("verification.step.review"),
          state: "current",
          note: t("verification.step.waiting"),
        },
        { key: "decision", title: t("verification.step.decision"), state: "next" },
      );
      break;
    case "IN_REVIEW":
      steps.push(
        {
          key: "review",
          title: t("verification.step.review"),
          state: "current",
          note: t("verification.step.checking"),
        },
        { key: "decision", title: t("verification.step.decision"), state: "next" },
      );
      break;
    case "AWAITING_INFO":
      steps.push(
        { key: "review", title: t("verification.step.review"), state: "done" },
        {
          key: "changes",
          title: t("verification.step.changes"),
          state: "current",
          note: c.decisionReason,
        },
      );
      break;
    case "APPROVED":
    case "REJECTED":
    case "EXPIRED":
      steps.push(
        { key: "review", title: t("verification.step.review"), state: "done" },
        {
          key: "decision",
          title: t(`verification.step.${c.status}` as MessageKey),
          state: "done",
          note: [decided, c.decisionReason].filter(Boolean).join(" · "),
        },
      );
      break;
    default:
      // A status this app does not know yet: shown as being checked, never as a decision.
      steps.push({ key: "review", title: t("verification.step.review"), state: "current" });
  }
  const refused = c.status === "REJECTED" || c.status === "AWAITING_INFO";
  return (
    <div className="flex flex-col gap-3">
      <h3 className="bv-type-label">
        {t(c.subject === "OWNER_KYC" ? "verification.owner.title" : "verification.cases.business")}
      </h3>
      <ol className="flex flex-col">
        {steps.map((s, i) => (
          <li
            key={s.key}
            aria-current={s.state === "current" ? "step" : undefined}
            className="flex gap-3"
          >
            <span className="flex flex-col items-center" aria-hidden="true">
              <span
                className={`mt-1.5 size-3 shrink-0 rounded-full border-2 ${
                  s.state === "done"
                    ? "border-primary bg-primary"
                    : s.state === "current"
                      ? "border-primary bg-background"
                      : "border-border-strong bg-background"
                }`}
              />
              {i < steps.length - 1 ? <span className="w-px grow bg-border-strong" /> : null}
            </span>
            <span className="flex min-w-0 flex-col pb-4">
              <span className="bv-type-body">
                {s.title}
                <span className="bv-type-caption text-fg-muted">
                  {" · "}
                  {t(`verification.state.${s.state}` as MessageKey)}
                </span>
              </span>
              {s.note ? (
                <span
                  role={refused && s.state !== "done" ? "alert" : undefined}
                  className="bv-type-caption text-fg-muted"
                >
                  {s.note}
                </span>
              ) : null}
            </span>
          </li>
        ))}
      </ol>
      {c.status === "AWAITING_INFO" ? (
        <p className="bv-type-body max-w-2xl">{t("verification.changes.hint")}</p>
      ) : null}
      {c.status === "REJECTED" ? (
        <p className="bv-type-body max-w-2xl">{t("verification.rejected.hint")}</p>
      ) : null}
      {c.documents.length > 0 ? (
        <ul className={listClass}>
          {c.documents.map((d) => (
            <li key={d.id} className="flex min-h-12 items-center justify-between gap-4 px-3 py-2">
              <span className="flex flex-col">
                <span className="bv-type-body">
                  {t(`verification.doc.${d.docType}` as MessageKey) ===
                  `verification.doc.${d.docType}`
                    ? d.docType
                    : t(`verification.doc.${d.docType}` as MessageKey)}
                </span>
                {d.expiresOn ? (
                  <span className="bv-type-caption text-fg-muted">
                    {t("verification.docs.expiresOn", { date: date(d.expiresOn) })}
                  </span>
                ) : null}
              </span>
              <span className="bv-type-label">
                {t(`verification.docStatus.${d.status}` as MessageKey)}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
