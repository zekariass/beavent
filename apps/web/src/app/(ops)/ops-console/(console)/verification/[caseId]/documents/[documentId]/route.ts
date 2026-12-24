import { NextResponse } from "next/server";
import { adminT } from "@/lib/ops/language";
import { staffApi } from "@/lib/ops/session";

/** Opens a submitted document: asks the API (with the fresh-code confirmation) for a 60 s signed URL, audited. */
export async function GET(
  _: Request,
  { params }: RouteContext<"/ops-console/verification/[caseId]/documents/[documentId]">,
) {
  const { caseId, documentId } = await params;
  const { data, response } = await (
    await staffApi({ stepUp: true })
  ).POST("/v1/admin/verification-cases/{caseId}/documents/{documentId}/access-url", {
    params: { path: { caseId, documentId } },
  });
  if (!data)
    return new NextResponse((await adminT()).t("admin.verification.docUnavailable"), {
      status: response.status,
    });
  return NextResponse.redirect(data.url, {
    headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  });
}
