import { color } from "@beavent/ui";
import { headers } from "next/headers";
import QRCode from "qrcode";
import { routeLanguage, translator } from "@/lib/i18n";
import { portalApi, unwrap } from "@/lib/business/session";
import { PageHeader, secondaryButtonClass } from "@/components/business/ui";
import { CopyLink } from "./CopyLink";

/** The public links of the business's locations (start of P-08 "listing preview": link now, QR code after approval). */
export default async function SharePage({ params }: PageProps<"/[lang]/business/o/[orgId]/share">) {
  const { lang, orgId } = await params;
  const language = routeLanguage(lang);
  const t = translator(language);
  const api = await portalApi(language);
  const org = unwrap(await api.GET("/v1/orgs/{orgId}", { params: { path: { orgId } } }));
  const locations = unwrap(
    await api.GET("/v1/orgs/{orgId}/locations", { params: { path: { orgId } } }),
  );
  const host = (await headers()).get("x-forwarded-host") ?? (await headers()).get("host");
  const proto = (await headers()).get("x-forwarded-proto") ?? "https";
  const origin = host ? `${host.startsWith("localhost") ? "http" : proto}://${host}` : "";
  // QR codes are scanned by cameras: always dark modules on a light ground, whatever the page's theme.
  const qrColors = { dark: color.light.text, light: color.light.background };
  const active = locations.items.filter((l) => l.status === "ACTIVE");
  const codes = new Map(
    await Promise.all(
      active.map(async (l) => {
        const url = `${origin}/b/${org.slug}/${l.slug}`;
        const options = { errorCorrectionLevel: "M" as const, margin: 2, color: qrColors };
        return [
          l.id,
          {
            svg: await QRCode.toString(url, { ...options, type: "svg" }),
            png: await QRCode.toDataURL(url, { ...options, width: 1024 }),
          },
        ] as const;
      }),
    ),
  );
  return (
    <>
      <PageHeader title={t("portal.share.title")} subtitle={t("portal.share.intro")} />
      <ul className="flex max-w-160 flex-col gap-6">
        {active.map((location) => {
          const url = `${origin}/b/${org.slug}/${location.slug}`;
          return (
            <li
              key={location.id}
              className="flex flex-col gap-4 rounded-xl border border-border bg-surface-raised p-6 sm:flex-row sm:items-start"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-3">
                <h2 className="bv-type-title2">{location.name}</h2>
                <a
                  href={`/${language}/b/${org.slug}/${location.slug}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="bv-type-title2 break-all font-normal text-primary hover:underline"
                >
                  {url.replace(/^https?:\/\//, "")}
                </a>
                <div className="flex flex-wrap gap-2">
                  <CopyLink
                    url={url}
                    copy={t("portal.share.copy")}
                    copied={t("portal.share.copied")}
                  />
                  <a
                    href={`/${language}/b/${org.slug}/${location.slug}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={secondaryButtonClass}
                  >
                    {t("portal.share.open")}
                  </a>
                  <a
                    href={codes.get(location.id)!.png}
                    download={`beavent-${org.slug}-${location.slug}.png`}
                    className={`${secondaryButtonClass} gap-2`}
                  >
                    <svg
                      aria-hidden
                      viewBox="0 0 24 24"
                      className="size-5 fill-none stroke-current stroke-[1.75]"
                    >
                      <rect x="4" y="4" width="6" height="6" rx="1" />
                      <rect x="14" y="4" width="6" height="6" rx="1" />
                      <rect x="4" y="14" width="6" height="6" rx="1" />
                      <path
                        d="M14 14h2v2h-2zM18 18h2v2h-2zM14 20h2M20 14v2"
                        strokeLinecap="round"
                      />
                    </svg>
                    {t("portal.share.qr")}
                  </a>
                </div>
              </div>
              <div
                className="size-24 shrink-0 overflow-hidden rounded-md"
                role="img"
                aria-label={t("portal.share.qr")}
                dangerouslySetInnerHTML={{ __html: codes.get(location.id)!.svg }}
              />
            </li>
          );
        })}
      </ul>
      <p className="bv-type-caption max-w-prose text-fg-muted">{t("portal.share.qrHint")}</p>
    </>
  );
}
