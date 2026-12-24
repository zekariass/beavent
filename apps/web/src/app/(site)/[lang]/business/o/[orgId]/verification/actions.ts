"use server";

import type { Schemas } from "@beavent/api-client";
import { revalidatePath } from "next/cache";
import { routeLanguage, translator } from "@/lib/i18n";
import { portalApi, problemMessage } from "@/lib/business/session";

export interface VerificationState {
  error?: string;
  done?: string;
}

const DOCUMENT_TYPES = ["application/pdf", "image/jpeg", "image/png"];
const DOCUMENT_MAX_BYTES = 15 * 1024 * 1024;
const MAX_DOCUMENTS = 8;

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();
const path = (language: string, orgId: string) => `/${language}/business/o/${orgId}/verification`;

type DocType = Schemas["VerificationDocumentInput"]["docType"];
type Entity = Schemas["LegalEntityInput"];

/**
 * Saves the business's registration details (the legal entity): the first time it is added, later it is changed.
 * Changing details that were verified sends them for checking again (the API does that).
 */
export async function saveBusinessDetails(
  language: string,
  orgId: string,
  entity: { id: string; registeredAddress?: Schemas["LegalEntity"]["registeredAddress"] } | null,
  _: VerificationState,
  form: FormData,
): Promise<VerificationState> {
  const t = translator(routeLanguage(language));
  const tin = text(form, "tin");
  const vat = text(form, "vatNumber");
  const licence = text(form, "tradeLicenseNumber");
  const taxRegime = text(form, "taxRegime") as Entity["taxRegime"];
  const registeredName = text(form, "registeredName");
  if (registeredName.length < 2) return { error: t("verification.details.nameMissing") };
  if (taxRegime === "VAT" && !vat) return { error: t("verification.details.vatMissing") };
  const body: Entity = {
    countryCode: "ET",
    entityType: text(form, "entityType") as Entity["entityType"],
    registeredName,
    taxRegime,
    ...(licence ? { tradeLicenseNumber: licence } : {}),
    ...(tin ? { tin } : {}),
    ...(vat ? { vatNumber: vat } : {}),
    ...(entity?.registeredAddress ? { registeredAddress: entity.registeredAddress } : {}),
    isDefault: true,
  };
  const api = await portalApi(language);
  const { response, error } = entity
    ? await api.PUT("/v1/orgs/{orgId}/legal-entities/{legalEntityId}", {
        params: { path: { orgId, legalEntityId: entity.id } },
        body,
      })
    : await api.POST("/v1/orgs/{orgId}/legal-entities", { params: { path: { orgId } }, body });
  if (!response.ok) return { error: problemMessage(error, language, t("verification.error")) };
  revalidatePath(path(language, orgId));
  return { done: t("verification.details.saved") };
}

/**
 * Sends the chosen documents (each uploaded as a sensitive KYC file: PDF, JPEG or PNG up to 15 MB) and opens the
 * verification case with them. Nothing is submitted unless every file went up.
 */
export async function submitDocuments(
  language: string,
  orgId: string,
  subject: "ORGANIZATION_KYB" | "OWNER_KYC",
  legalEntityId: string | null,
  _: VerificationState,
  form: FormData,
): Promise<VerificationState> {
  const t = translator(routeLanguage(language));
  const types = form.getAll("docType").map(String);
  const files = form.getAll("file");
  const expiries = form.getAll("expiresOn").map(String);
  const rows = types.flatMap((docType, i) => {
    const file = files[i];
    return file instanceof File && file.size > 0
      ? [{ docType: docType as DocType, file, expiresOn: expiries[i] || undefined }]
      : [];
  });
  if (rows.length === 0) return { error: t("verification.docs.none") };
  if (rows.length > MAX_DOCUMENTS) return { error: t("verification.docs.tooMany") };
  for (const row of rows) {
    if (!DOCUMENT_TYPES.includes(row.file.type)) return { error: t("verification.docs.wrongType") };
    if (row.file.size > DOCUMENT_MAX_BYTES) return { error: t("verification.docs.tooLarge") };
  }
  const api = await portalApi(language);
  const documents: Schemas["VerificationDocumentInput"][] = [];
  for (const row of rows) {
    const started = await api.POST("/v1/orgs/{orgId}/files", {
      params: { path: { orgId } },
      body: {
        purpose: "KYC",
        contentType: row.file.type,
        sizeBytes: row.file.size,
        fileName: row.file.name.slice(0, 200),
      },
    });
    if (!started.data)
      return { error: problemMessage(started.error, language, t("verification.docs.failed")) };
    const { file: created, upload } = started.data;
    try {
      const sent = await fetch(upload.url, {
        method: upload.method,
        headers: upload.headers,
        body: new Uint8Array(await row.file.arrayBuffer()),
      });
      if (!sent.ok) return { error: t("verification.docs.failed") };
    } catch {
      return { error: t("verification.docs.failed") };
    }
    const completed = await api.POST("/v1/orgs/{orgId}/files/{fileId}/complete", {
      params: { path: { orgId, fileId: created.id } },
    });
    if (!completed.data)
      return { error: problemMessage(completed.error, language, t("verification.docs.failed")) };
    if (completed.data.status === "REJECTED") return { error: t("verification.docs.rejected") };
    documents.push({
      docType: row.docType,
      fileId: created.id,
      ...(row.expiresOn ? { expiresOn: row.expiresOn } : {}),
    });
  }
  const { response, error } = await api.POST("/v1/orgs/{orgId}/verification-cases", {
    params: { path: { orgId } },
    body: { subject, ...(legalEntityId ? { legalEntityId } : {}), documents },
  });
  if (!response.ok) return { error: problemMessage(error, language, t("verification.error")) };
  revalidatePath(path(language, orgId));
  return { done: t("verification.docs.sent") };
}
