"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { isProblem } from "@beavent/api-client";
import { OPS_INTERNAL, adminPath } from "@/lib/admin-path";
import { adminT } from "@/lib/ops/language";
import { problemMessage, staffApi } from "@/lib/ops/session";

export interface MergeState {
  error?: string;
}

/** Merges the duplicate into the venue kept (fresh code, audited with the reason), then opens the kept venue. */
export async function mergeVenue(
  venueId: string,
  intoVenueId: string,
  _: MergeState,
  form: FormData,
): Promise<MergeState> {
  const admin = await adminT();
  const { t } = admin;
  const reason = String(form.get("reason") ?? "").trim();
  if (reason.length < 5) return { error: t("admin.err.reasonShort") };
  const { data, error } = await (
    await staffApi({ stepUp: true })
  ).POST("/v1/admin/venues/{venueId}/merge", {
    params: { path: { venueId } },
    body: { intoVenueId, reason },
  });
  if (!data) {
    const code = isProblem(error) ? error.code : undefined;
    return {
      error:
        code === "IMMUTABLE"
          ? t("admin.venueMerge.alreadyMerged")
          : code === "CONFLICT"
            ? t("admin.venueMerge.notActive")
            : code === "CONSTRAINT_VIOLATION"
              ? t("admin.venueMerge.otherCountry")
              : problemMessage(error, admin, t("admin.venueMerge.failed")),
    };
  }
  revalidatePath(`${OPS_INTERNAL}/venues`);
  redirect(
    adminPath(
      `/venues/${intoVenueId}?merged=${venueId}&dates=${data.moved.dates}&tickets=${data.moved.ticketsKeepingAddress}`,
    ),
  );
}
