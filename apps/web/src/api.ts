import type { GovernanceTraceEvent, HealthResponse, Role, RoleAccess } from '@kintrace/shared';

export interface ChatOk { runId: string; role: Role; reply: string; traces: GovernanceTraceEvent[]; mockMode: boolean }
export interface ChatFail { error: string; runId?: string; traces?: GovernanceTraceEvent[]; status: number }
export interface LogResult { ok: boolean; status: number; reason?: string; error?: string; trace?: GovernanceTraceEvent }
export interface MekoLogRow { log_id: string; query: string; band: string; reason: string | null }
export interface MekoLogs { role: Role; mockMode: boolean; logs: { datapack: string; rows?: MekoLogRow[]; raw?: string }[] }

const json = { 'content-type': 'application/json' };

export const getHealth = (): Promise<HealthResponse> => fetch('/api/health').then((r) => r.json());
export const getRoles = (): Promise<RoleAccess[]> => fetch('/api/roles').then((r) => r.json()).then((d) => d.roles);
export const getTraces = (): Promise<GovernanceTraceEvent[]> => fetch('/api/traces').then((r) => r.json()).then((d) => d.traces);
// One in-flight request per role, so React StrictMode's double effect run does not call Meko twice.
const inflight = new Map<Role, Promise<MekoLogs>>();
export function getMekoLog(role: Role): Promise<MekoLogs> {
  let p = inflight.get(role);
  if (!p) {
    p = fetch(`/api/traces/meko?role=${role}`).then((r) => r.json()).finally(() => inflight.delete(role));
    inflight.set(role, p);
  }
  return p;
}

export async function postChat(role: Role, message: string): Promise<ChatOk | ChatFail> {
  try {
    const res = await fetch('/api/chat', { method: 'POST', headers: json, body: JSON.stringify({ role, message }) });
    const body = await res.json();
    return res.ok ? (body as ChatOk) : { ...body, error: body.error ?? `HTTP ${res.status}`, status: res.status };
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Network error', status: 0 };
  }
}

export async function postLog(role: Role, entry: string, category: string, datapack: string): Promise<LogResult> {
  try {
    const res = await fetch('/api/logs', { method: 'POST', headers: json, body: JSON.stringify({ role, entry, category, datapack }) });
    return { ...(await res.json()), status: res.status };
  } catch (e) {
    return { ok: false, status: 0, error: e instanceof Error ? e.message : 'Network error' };
  }
}

export const clearTraces = (): Promise<unknown> => fetch('/api/traces/clear', { method: 'POST' }).then((r) => r.json());
