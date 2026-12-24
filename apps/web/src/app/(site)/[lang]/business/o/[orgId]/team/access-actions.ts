"use server";

import { parsePhone } from "@beavent/i18n";
import { revalidatePath } from "next/cache";
import type { GuardedState } from "@/components/business/GuardedDialog";
import { routeLanguage, translator } from "@/lib/i18n";
import { portalApi, problemMessage } from "@/lib/business/session";
import { actingClient, proofFrom, stepUpNeeded } from "@/lib/business/step-up";

// Who is on the team and what each role can do (W-BC-25). Anything that changes who can handle money or settings may
// answer "a fresh code first": the dialog then asks for the code and sends the same form again.

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();
const page = (language: string, orgId: string) => `/${language}/business/o/${orgId}/team`;

/** A phone number as the API wants it (+251…), or an email address; null when it is neither. */
function contactOf(raw: string): { phone: string } | { email: string } | null {
  if (raw.includes("@")) return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw) ? { email: raw } : null;
  const phone = parsePhone(raw);
  return phone.ok ? { phone: phone.e164 } : null;
}

/** Sends an invitation to a phone number or an email address, for a role (and, when given, some locations). */
export async function inviteMember(
  language: string,
  orgId: string,
  form: FormData,
): Promise<GuardedState> {
  const t = translator(routeLanguage(language));
  const contact = contactOf(text(form, "contact"));
  const roleId = text(form, "roleId");
  if (!contact || !roleId) return { error: t("access.invite.badContact") };
  const acting = await actingClient(language, proofFrom(form));
  if ("error" in acting) return { stepUp: true, error: acting.error };
  const locationIds = form.getAll("locationIds").map(String);
  const { response, error } = await acting.api.POST("/v1/orgs/{orgId}/invitations", {
    params: { path: { orgId } },
    body: { ...contact, roleId, locationIds: locationIds.length > 0 ? locationIds : undefined },
  });
  if (!response.ok) {
    if (stepUpNeeded(error)) return { stepUp: true };
    return { error: problemMessage(error, language, t("access.error")) };
  }
  revalidatePath(page(language, orgId));
  return { done: t("access.invite.title") };
}

export interface InvitationCopy {
  id: string;
  phone?: string;
  email?: string;
  roleId: string;
  locationIds?: string[];
}

/** An invitation that ran out or got lost is sent again: the old one is cancelled and a new one made. */
export async function resendInvitation(
  language: string,
  orgId: string,
  invitation: InvitationCopy,
): Promise<GuardedState> {
  const t = translator(routeLanguage(language));
  const api = await portalApi(language);
  const revoked = await api.DELETE("/v1/orgs/{orgId}/invitations/{invitationId}", {
    params: { path: { orgId, invitationId: invitation.id } },
  });
  // An invitation that already ran out cannot be cancelled: that is fine, it is replaced all the same.
  if (!revoked.response.ok && revoked.response.status !== 404 && revoked.response.status !== 409) {
    return { error: problemMessage(revoked.error, language, t("access.error")) };
  }
  const contact = invitation.phone ? { phone: invitation.phone } : { email: invitation.email };
  const { response, error } = await api.POST("/v1/orgs/{orgId}/invitations", {
    params: { path: { orgId } },
    body: {
      ...(contact as { phone: string } | { email: string }),
      roleId: invitation.roleId,
      locationIds: invitation.locationIds?.length ? invitation.locationIds : undefined,
    },
  });
  if (!response.ok) return { error: problemMessage(error, language, t("access.error")) };
  revalidatePath(page(language, orgId));
  return { done: t("access.invite.resent") };
}

export async function cancelInvitation(
  language: string,
  orgId: string,
  invitationId: string,
): Promise<GuardedState> {
  const t = translator(routeLanguage(language));
  const { response, error } = await (
    await portalApi(language)
  ).DELETE("/v1/orgs/{orgId}/invitations/{invitationId}", {
    params: { path: { orgId, invitationId } },
  });
  if (!response.ok) return { error: problemMessage(error, language, t("access.error")) };
  revalidatePath(page(language, orgId));
  return { done: t("access.invite.cancel") };
}

/** Changes a member's role and the locations they work at. */
export async function changeMember(
  language: string,
  orgId: string,
  memberId: string,
  form: FormData,
): Promise<GuardedState> {
  const t = translator(routeLanguage(language));
  const acting = await actingClient(language, proofFrom(form));
  if ("error" in acting) return { stepUp: true, error: acting.error };
  const locationIds = form.getAll("locationIds").map(String);
  const { response, error } = await acting.api.PATCH("/v1/orgs/{orgId}/members/{memberId}", {
    params: { path: { orgId, memberId } },
    body: {
      roleId: text(form, "roleId") || undefined,
      allLocations: locationIds.length === 0,
      locationIds,
    },
  });
  if (!response.ok) {
    if (stepUpNeeded(error)) return { stepUp: true };
    return { error: problemMessage(error, language, t("access.error")) };
  }
  revalidatePath(page(language, orgId));
  return { done: t("access.member.save") };
}

/** Suspends a member's sign-in, or turns it back on. */
export async function setMemberStatus(
  language: string,
  orgId: string,
  memberId: string,
  status: "ACTIVE" | "SUSPENDED",
  form: FormData,
): Promise<GuardedState> {
  const t = translator(routeLanguage(language));
  const acting = await actingClient(language, proofFrom(form));
  if ("error" in acting) return { stepUp: true, error: acting.error };
  const { response, error } = await acting.api.PATCH("/v1/orgs/{orgId}/members/{memberId}", {
    params: { path: { orgId, memberId } },
    body: { status },
  });
  if (!response.ok) {
    if (stepUpNeeded(error)) return { stepUp: true };
    return { error: problemMessage(error, language, t("access.error")) };
  }
  revalidatePath(page(language, orgId));
  return { done: status === "ACTIVE" ? t("access.member.reactivate") : t("access.member.suspend") };
}

export async function removeMember(
  language: string,
  orgId: string,
  memberId: string,
  form: FormData,
): Promise<GuardedState> {
  const t = translator(routeLanguage(language));
  const acting = await actingClient(language, proofFrom(form));
  if ("error" in acting) return { stepUp: true, error: acting.error };
  const { response, error } = await acting.api.DELETE("/v1/orgs/{orgId}/members/{memberId}", {
    params: { path: { orgId, memberId } },
  });
  if (!response.ok) {
    if (stepUpNeeded(error)) return { stepUp: true };
    return { error: problemMessage(error, language, t("access.error")) };
  }
  revalidatePath(page(language, orgId));
  return { done: t("access.member.remove") };
}

/** A role of the business's own: new (`roleId` empty) or changed. */
export async function saveRole(
  language: string,
  orgId: string,
  roleId: string | null,
  form: FormData,
): Promise<GuardedState> {
  const t = translator(routeLanguage(language));
  const name = text(form, "name");
  const permissions = form.getAll("permissions").map(String);
  if (!name) return { error: t("access.error") };
  if (permissions.length === 0) return { error: t("access.roles.pickOne") };
  const acting = await actingClient(language, proofFrom(form));
  if ("error" in acting) return { stepUp: true, error: acting.error };
  const description = text(form, "description");
  const result = roleId
    ? await acting.api.PATCH("/v1/orgs/{orgId}/roles/{roleId}", {
        params: { path: { orgId, roleId } },
        body: { name, description, permissions },
      })
    : await acting.api.POST("/v1/orgs/{orgId}/roles", {
        params: { path: { orgId } },
        body: {
          name,
          description: description || undefined,
          basedOnRoleId: text(form, "basedOn") || undefined,
          permissions,
        },
      });
  if (!result.response.ok) {
    if (stepUpNeeded(result.error)) return { stepUp: true };
    return { error: problemMessage(result.error, language, t("access.error")) };
  }
  revalidatePath(page(language, orgId));
  return { done: t("access.roles.save") };
}

export async function deleteRole(
  language: string,
  orgId: string,
  roleId: string,
  form: FormData,
): Promise<GuardedState> {
  const t = translator(routeLanguage(language));
  const acting = await actingClient(language, proofFrom(form));
  if ("error" in acting) return { stepUp: true, error: acting.error };
  const { response, error } = await acting.api.DELETE("/v1/orgs/{orgId}/roles/{roleId}", {
    params: { path: { orgId, roleId } },
  });
  if (!response.ok) {
    if (stepUpNeeded(error)) return { stepUp: true };
    return { error: problemMessage(error, language, t("access.error")) };
  }
  revalidatePath(page(language, orgId));
  return { done: t("access.roles.delete") };
}
