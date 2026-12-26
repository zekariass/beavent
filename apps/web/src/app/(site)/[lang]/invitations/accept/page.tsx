import { createApiClient } from "@beavent/api-client";
import type { Language, Translate } from "@beavent/i18n";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { SignInForm } from "@/app/(site)/[lang]/business/sign-in/SignInForm";
import { dayOf } from "@/components/business/when";
import { buttonClass, secondaryButtonLargeClass } from "@/components/business/ui";
import { roleName } from "@/lib/business/access";
import { ACCESS_COOKIE, API_URL, publicApi } from "@/lib/business/session";
import { Wordmark } from "@/components/Wordmark";
import { routeLanguage, translator } from "@/lib/i18n";
import { InvitationAnswer } from "./InvitationAnswer";
import { signOutForInvitation } from "./actions";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
  // The address carries the invitation's token: never send it on to another site.
  referrer: "no-referrer",
};

/** Invitations are sent from Ethiopia; their last day is read on Addis Ababa's calendar. */
const ZONE = "Africa/Addis_Ababa";

/**
 * The page a team invitation opens (B1/W1), from the SMS or email in the reader's language. It shows who invited the
 * person to which business with which role; signed out, the business sign-in is right here (DD10) and comes back to
 * this page; the person it was sent to accepts (and lands in the business console, or is told to use the Beavent
 * Business app for a door role) or declines. Expired, cancelled, used and someone-else's invitations each say so.
 */
export default async function InvitationPage({
  params,
  searchParams,
}: PageProps<"/[lang]/invitations/accept">) {
  await connection();
  const language = routeLanguage((await params).lang);
  const t = translator(language);
  const raw = (await searchParams).token;
  const token = (Array.isArray(raw) ? raw[0] : raw)?.trim() ?? "";
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(token)) {
    return (
      <Panel language={language} t={t} title={t("invite.missing.title")}>
        <p className="bv-type-body text-fg-muted">{t("invite.missing.body")}</p>
      </Panel>
    );
  }

  const access = (await cookies()).get(ACCESS_COOKIE)?.value;
  const signedInApi = access
    ? createApiClient({
        baseUrl: API_URL,
        getAccessToken: () => access,
        getLanguage: () => language,
      })
    : null;
  let read = await (signedInApi ?? publicApi(language))
    .POST("/v1/invitations/preview", { body: { token } })
    .catch(() => null);
  let signedIn = signedInApi !== null;
  // A session that no longer works reads as signed out.
  if (read?.response.status === 401) {
    signedIn = false;
    read = await publicApi(language)
      .POST("/v1/invitations/preview", { body: { token } })
      .catch(() => null);
  }
  const self = `/${language}/invitations/accept?token=${encodeURIComponent(token)}`;

  if (!read || (!read.data && read.response.status !== 404)) {
    const limited = read?.response.status === 429;
    return (
      <Panel
        language={language}
        t={t}
        title={t(limited ? "invite.error.limit" : "invite.error.load")}
      >
        <Link href={self} className={`${secondaryButtonLargeClass} self-start`}>
          {t("invite.error.retry")}
        </Link>
      </Panel>
    );
  }
  const invitation = read.data;
  if (!invitation) {
    return (
      <Panel language={language} t={t} title={t("invite.missing.title")}>
        <p className="bv-type-body text-fg-muted">{t("invite.missing.body")}</p>
      </Panel>
    );
  }

  const business = invitation.organizationName;
  const role = roleName(t, {
    code: invitation.roleCode,
    name: invitation.roleName,
    isSystem: invitation.roleIsSystem,
  });
  const contact = invitation.sentTo;

  switch (invitation.status) {
    case "PENDING":
      break;
    case "EXPIRED":
      return (
        <Panel language={language} t={t} title={t("invite.expired.title")}>
          <p className="bv-type-body text-fg-muted">{t("invite.expired.body", { business })}</p>
        </Panel>
      );
    case "DECLINED":
      return (
        <Panel language={language} t={t} title={t("invite.declined.title")}>
          <p className="bv-type-body text-fg-muted">{t("invite.declined.body", { business })}</p>
        </Panel>
      );
    case "ACCEPTED":
      return signedIn && invitation.forYou ? (
        <Panel language={language} t={t} title={t("invite.member.title", { business })}>
          {invitation.appOnly ? (
            <p className="bv-type-body text-fg-muted">{t("invite.member.app")}</p>
          ) : (
            <Link href={`/${language}/business/orgs`} className={`${buttonClass} self-start`}>
              {t("invite.member.open")}
            </Link>
          )}
        </Panel>
      ) : (
        <Panel language={language} t={t} title={t("invite.accepted.title")}>
          <p className="bv-type-body text-fg-muted">{t("invite.accepted.body")}</p>
          <Link
            href={`/${language}/business/sign-in`}
            className={`${secondaryButtonLargeClass} self-start`}
          >
            {t("invite.accepted.signIn")}
          </Link>
        </Panel>
      );
    default:
      // REVOKED, and any state this page does not know yet: no longer open.
      return (
        <Panel language={language} t={t} title={t("invite.revoked.title")}>
          <p className="bv-type-body text-fg-muted">{t("invite.revoked.body", { business })}</p>
        </Panel>
      );
  }

  const intro = (
    <>
      <p className="bv-type-body text-fg">
        {invitation.invitedBy
          ? t("invite.page.body", { name: invitation.invitedBy, role })
          : t("invite.page.bodyNoName", { role })}
      </p>
      <p className="bv-type-caption text-fg-muted">
        {t("invite.page.sentTo", {
          contact,
          date: dayOf(invitation.expiresAt, ZONE, language).primary,
        })}
      </p>
    </>
  );

  if (!signedIn) {
    return (
      <Panel language={language} t={t} title={t("invite.page.title", { business })}>
        {intro}
        <p className="bv-type-label text-fg">{t("invite.page.signIn", { contact })}</p>
        <SignInForm
          language={language}
          next={self}
          labels={{
            destination: t("portal.signIn.destination"),
            hint: t("portal.signIn.hint"),
            sendCode: t("portal.signIn.sendCode"),
            codeSentTo: t("portal.signIn.codeSentTo"),
            submit: t("portal.signIn.submit"),
          }}
        />
      </Panel>
    );
  }

  if (!invitation.forYou) {
    return (
      <Panel language={language} t={t} title={t("invite.wrongAccount.title")}>
        <p className="bv-type-body text-fg-muted">{t("invite.wrongAccount.body", { contact })}</p>
        <form action={signOutForInvitation.bind(null, language, token)}>
          <button className={`${secondaryButtonLargeClass} w-full`}>
            {t("invite.wrongAccount.signOut")}
          </button>
        </form>
      </Panel>
    );
  }

  return (
    <Panel language={language} t={t} title={t("invite.page.title", { business })}>
      {intro}
      <InvitationAnswer
        language={language}
        token={token}
        business={business}
        appOnly={invitation.appOnly}
      />
    </Panel>
  );
}

/** Like the business sign-in (W-BC-01): one raised panel on the canvas with the wordmark and the page's title. */
function Panel({
  language,
  t,
  title,
  children,
}: {
  language: Language;
  t: Translate;
  title: string;
  children: ReactNode;
}) {
  return (
    <main className="flex flex-1 items-center justify-center px-4 py-16">
      <div className="flex w-full max-w-110 flex-col gap-4 rounded-xl border border-border bg-surface-raised p-8">
        <span className="self-start">
          <Wordmark href={`/${language}`} label={t("app.name")} />
        </span>
        <h1 className="bv-type-title1 text-balance">{title}</h1>
        {children}
      </div>
    </main>
  );
}
