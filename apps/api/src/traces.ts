import { randomUUID } from 'node:crypto';
import type { GovernanceTraceEvent, Role, TraceTool } from '@kintrace/shared';

const MAX_EVENTS = 100;
const buffer: GovernanceTraceEvent[] = []; // oldest first, in memory only

export const isMockMode = () => process.env.MOCK_MODE !== 'false';

export function recordTrace(e: Omit<GovernanceTraceEvent, 'id' | 'timestamp' | 'allowed' | 'mock'> & { mock?: boolean }): GovernanceTraceEvent {
  const event: GovernanceTraceEvent = {
    ...e,
    id: randomUUID(),
    timestamp: new Date().toISOString(),
    allowed: e.decision === 'ALLOWED',
    mock: e.mock ?? isMockMode(),
  };
  buffer.push(event);
  if (buffer.length > MAX_EVENTS) buffer.shift();
  return event;
}

/** Newest first. */
export function listTraces(role?: Role): GovernanceTraceEvent[] {
  return buffer.filter((e) => !role || e.role === role).reverse();
}

export function blockedTrace(role: Role, requestedDatapack: string, tool: TraceTool, reason: string, runId: string, query?: string) {
  return recordTrace({ runId, role, requestedDatapack, decision: 'BLOCKED', reason, tool, query });
}
