export const DATAPACKS = ['daily-care-logs', 'pharmacy-meds', 'clinical-notes', 'billing-admin'] as const;
export type Datapack = (typeof DATAPACKS)[number];

export const ROLES = ['caregiver', 'pharmacist', 'clinical', 'billing'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_DATAPACK_ALLOWLIST: Readonly<Record<Role, readonly Datapack[]>> = {
  caregiver: ['daily-care-logs'],
  pharmacist: ['pharmacy-meds'],
  clinical: ['clinical-notes', 'daily-care-logs', 'pharmacy-meds'],
  billing: ['billing-admin'],
};

export interface GovernanceTraceEvent {
  id: string;
  timestamp: string; // ISO 8601
  role: Role;
  requestedDatapack: Datapack;
  allowed: boolean;
  reason: string;
  query?: string;
  mekoTraceId?: string;
}

export interface RoleAccess {
  role: Role;
  allowed: Datapack[];
  blocked: Datapack[];
}

export interface HealthResponse {
  status: 'ok';
  app: 'KinTrace';
  mockMode: boolean;
  mekoConfigured: boolean;
}
