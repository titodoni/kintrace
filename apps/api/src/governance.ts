import { DATAPACKS, ROLES, ROLE_DATAPACK_ALLOWLIST, type Datapack, type Role } from '@kintrace/shared';

export function validateAccess(role: string, requestedDatapack: string): { allowed: boolean; reason: string } {
  if (!(ROLES as readonly string[]).includes(role)) {
    return { allowed: false, reason: `Unknown role "${role}"` };
  }
  if (!(DATAPACKS as readonly string[]).includes(requestedDatapack)) {
    return { allowed: false, reason: `Unknown datapack "${requestedDatapack}"` };
  }
  const allowed = ROLE_DATAPACK_ALLOWLIST[role as Role].includes(requestedDatapack as Datapack);
  return allowed
    ? { allowed: true, reason: `Role "${role}" is allowlisted for "${requestedDatapack}"` }
    : { allowed: false, reason: `Role "${role}" is not allowlisted for "${requestedDatapack}"` };
}
