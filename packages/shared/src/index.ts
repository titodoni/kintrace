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

export type TraceDecision = 'ALLOWED' | 'BLOCKED';
export type TraceTool = 'context_search' | 'memory_add' | 'selflearning_query_log';

export interface GovernanceTraceEvent {
  id: string;
  runId: string;
  timestamp: string; // ISO 8601
  role: Role;
  /** Raw datapack name as requested (may be invalid when the model or user supplied garbage). */
  requestedDatapack: string;
  decision: TraceDecision;
  allowed: boolean;
  reason: string;
  tool: TraceTool;
  query?: string;
  /** Present on ALLOWED events. */
  latencyMs?: number;
  snippets?: string[];
  mekoIds?: string[];
  error?: string;
  mock: boolean;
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
  stateLoaded: boolean;
  llmConfigured: boolean;
}
