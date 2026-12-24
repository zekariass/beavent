"use server";

import { minorFromInput } from "@beavent/money";
import { revalidatePath } from "next/cache";
import { OPS_INTERNAL } from "@/lib/admin-path";
import { adminT } from "@/lib/ops/language";
import { problemMessage, staffApi } from "@/lib/ops/session";

export interface ReconState {
  error?: string;
  done?: string;
}

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

/** Birr as typed ("1,250.50") to minor units; null when empty or not an amount. */
function minor(value: string): number | null | undefined {
  if (!value.trim()) return null;
  return minorFromInput(value) ?? undefined;
}

export async function uploadStatement(_: ReconState, form: FormData): Promise<ReconState> {
  const admin = await adminT();
  const { t } = admin;
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: t("admin.recon.chooseFile") };
  const closing = minor(text(form, "closing"));
  if (closing === undefined) return { error: t("admin.recon.badClosing") };
  const opening = minor(text(form, "opening"));
  if (opening === undefined) return { error: t("admin.recon.badOpening") };
  const { data, error } = await (
    await staffApi()
  ).POST("/v1/admin/reconciliation/statements", {
    body: {
      providerAccountId: text(form, "account"),
      from: text(form, "from"),
      to: text(form, "to"),
      openingBalanceMinor: opening,
      closingBalanceMinor: closing,
      csv: await file.text(),
    },
  });
  if (!data) return { error: problemMessage(error, admin, t("admin.recon.notImported")) };
  revalidatePath(`${OPS_INTERNAL}/reconciliation`);
  return {
    done: t("admin.recon.imported.done", {
      lines: data.lines,
      matched: data.matched,
      exceptions: data.exceptions,
    }),
  };
}

export async function resolveException(
  statementId: string,
  lineId: string | null,
  attemptId: string | null,
  _: ReconState,
  form: FormData,
): Promise<ReconState> {
  const admin = await adminT();
  const { t } = admin;
  const note = text(form, "note");
  if (note.length < 3) return { error: t("admin.recon.sayWhy") };
  const { response, error } = await (
    await staffApi()
  ).POST("/v1/admin/reconciliation/resolutions", {
    body: {
      statementId,
      ...(lineId ? { lineId } : {}),
      ...(attemptId ? { attemptId } : {}),
      note,
    },
  });
  if (!response.ok) return { error: problemMessage(error, admin, t("admin.err.notSaved")) };
  revalidatePath(`${OPS_INTERNAL}/reconciliation`);
  return { done: t("admin.savedShort") };
}
