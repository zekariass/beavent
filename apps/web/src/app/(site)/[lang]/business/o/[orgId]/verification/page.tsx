import type { Schemas } from "@beavent/api-client";
import { defaultDisplayPreferences, formatDualDate } from "@beavent/calendar";
import type { MessageKey } from "@beavent/i18n";
import { calendarLanguage, dualInline } from "@beavent/venue";
import {
  Notice,
  PageHeader,
  Section,
  StatusLabel,
  listClass,
  type StatusTone,
} from "@/components/business/ui";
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
  const date = (iso: string) => dualInline(formatDualDate(new Date(iso), prefs, { year: true }));
  const kyb = cases.items.filter((c) => c.subject === "ORGANIZATION_KYB");
  const owner = cases.items.filter((c) => c.subject === "OWNER_KYC");
  const kybOpen = kyb.some((c) => OPEN.includes(c.status));
  const ownerOpen = owner.some((c) => OPEN.includes(c.status));
  const status = org.verificationStatus;
  const kybDone = status === "VERIFIED" && kyb.some((c) => c.status === "APPROVED");
  const canSendBusiness = Boolean(entity) && !kybOpen && !kybDone;
  const ownerApproved = owner.some((c) => c.status === "APPROVED");
  const canSendOwner = !ownerOpen && !ownerApproved;

  return (
    <>
      <PageHeader title={t("verification.title")} subtitle={t("verification.intro")} />

      <p role="status" className="bv-type-body flex max-w-3xl items-center gap-3">
        <span className="bv-type-label-strong">{t("verification.status.label")}</span>
        <StatusLabel
          tone={
            status === "VERIFIED"
              ? "success"
              : status === "PENDING"
                ? "warning"
                : status === "REJECTED"
                  ? "danger"
                  : "neutral"
          }
        >
          {t(
            (["VERIFIED", "PENDING", "REJECTED"].includes(status)
              ? `verification.org.${status}`
              : "verification.org.UNVERIFIED") as MessageKey,
          )}
        </StatusLabel>
      </p>

      {cases.items.length > 0 ? (
        <Section title={t("verification.cases.title")}>
          <ul className="flex flex-col gap-10">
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
        <BusinessDetailsForm
          language={language}
          orgId={orgId}
          entity={entity}
          secondary={canSendBusiness || (Boolean(entity) && canSendOwner)}
        />
      </Section>

      <Section title={t("verification.docs.title")}>
        {!entity ? (
          <p className="bv-type-body text-fg-muted">{t("verification.docs.needDetails")}</p>
        ) : kybOpen ? (
          <p className="bv-type-body text-fg-muted">{t("verification.docs.open")}</p>
        ) : kybDone ? (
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
        ) : ownerApproved ? (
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
              secondary={canSendBusiness || !entity}
            />
          </>
        )}
      </Section>
    </>
  );
}

const docTone = (status: string): StatusTone =>
  status === "ACCEPTED" ? "success" : status === "REJECTED" ? "danger" : "neutral";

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
  const noted = steps.filter((x) => x.note);
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <h3 className="bv-type-title2">
        {t(c.subject === "OWNER_KYC" ? "verification.owner.title" : "verification.cases.business")}
      </h3>
      <ol className="grid grid-cols-3 gap-2">
        {steps.map((s) => (
          <li
            key={s.key}
            aria-current={s.state === "current" ? "step" : undefined}
            className="flex flex-col gap-2"
          >
            <span
              aria-hidden="true"
              className={`h-1 rounded-full ${s.state === "next" ? "bg-border" : "bg-primary"}`}
            />
            <span
              className={`bv-type-label-strong ${s.state === "next" ? "text-fg-muted" : "text-fg"}`}
            >
              {s.title}
              <span className="bv-type-caption font-normal text-fg-muted">
                {" · "}
                {t(`verification.state.${s.state}` as MessageKey)}
              </span>
            </span>
          </li>
        ))}
      </ol>
      {noted.map((s) =>
        refused && s.state !== "done" ? (
          <Notice key={s.key} tone={c.status === "REJECTED" ? "danger" : "warning"}>
            {s.note}
          </Notice>
        ) : (
          <p key={s.key} className="bv-type-caption text-fg-muted">
            {s.title}: {s.note}
          </p>
        ),
      )}
      {c.status === "AWAITING_INFO" ? (
        <p className="bv-type-body max-w-2xl">{t("verification.changes.hint")}</p>
      ) : null}
      {c.status === "REJECTED" ? (
        <p className="bv-type-body max-w-2xl">{t("verification.rejected.hint")}</p>
      ) : null}
      {c.documents.length > 0 ? (
        <ul className={listClass.replace("border-y", "border-b")}>
          {c.documents.map((d) => (
            <li key={d.id} className="flex min-h-16 items-center gap-4 py-3">
              <span
                aria-hidden
                className="flex size-10 shrink-0 items-center justify-center rounded-full bg-surface"
              >
                <svg viewBox="0 0 24 24" className="size-5 fill-none stroke-fg-muted stroke-[1.75]">
                  <path
                    d="M7 3h7l5 5v13H7zM14 3v5h5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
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
              <StatusLabel tone={docTone(d.status)}>
                {t(`verification.docStatus.${d.status}` as MessageKey)}
              </StatusLabel>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
