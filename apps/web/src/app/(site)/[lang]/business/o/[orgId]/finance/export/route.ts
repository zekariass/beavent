import { NextResponse } from "next/server";
import { routeLanguage } from "@/lib/i18n";
import { portalApi } from "@/lib/business/session";

/** The period's money movements as a spreadsheet, fetched with the signed-in session. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ lang: string; orgId: string }> },
) {
  const { lang, orgId } = await params;
  const url = new URL(request.url);
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  if (!from || !to) return new NextResponse("Choose a period.", { status: 400 });
  const { data, response } = await (
    await portalApi(routeLanguage(lang))
  ).GET("/v1/orgs/{orgId}/finance/export", {
    params: { path: { orgId }, query: { from, to } },
    parseAs: "text",
  });
  if (data === undefined)
    return new NextResponse("The report could not be made.", { status: response.status });
  return new NextResponse(data, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="beavent-${from}-${to}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
