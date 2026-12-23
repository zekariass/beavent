import type { MessageKey, Translate } from "@beavent/i18n";

/** The words for something the API names by a code: ours when we have them, the API's own words otherwise. */
export function wordFor(t: Translate, key: string, fallback: string): string {
  const said = t(key as MessageKey);
  return said === key ? fallback : said;
}

/** What the permission catalogue and the roles give us, shaped for the dialogs (plain data: it crosses to the browser). */
export interface PermissionChoice {
  code: string;
  module: string;
  description: string;
  sensitive: boolean;
}

export interface RoleChoice {
  id: string;
  code: string;
  name: string;
  description: string;
  isSystem: boolean;
  permissions: string[];
}

export interface LocationChoice {
  id: string;
  label: string;
}

export const roleName = (t: Translate, role: Pick<RoleChoice, "code" | "name" | "isSystem">) =>
  role.isSystem ? wordFor(t, `access.role.${role.code}`, role.name) : role.name;

export const roleHint = (
  t: Translate,
  role: Pick<RoleChoice, "code" | "description" | "isSystem">,
) =>
  role.isSystem ? wordFor(t, `access.roleHint.${role.code}`, role.description) : role.description;
