import { randomUUID } from 'node:crypto';
import type { GovernanceTraceEvent, Role, TraceTool } from '@kintrace/shared';

const MAX_EVENTS = 100;
const buffer: GovernanceTraceEvent[] = []; // oldest first, in memory only

export const isMockMode = () => process.env.MOCK_MODE !== 'false';

type TraceInput = Omit<GovernanceTraceEvent, 'id' | 'timestamp' | 'allowed' | 'mock'> & { mock?: boolean };

/** Builds an event without adding it to the audit buffer. */
export function buildTrace(e: TraceInput): GovernanceTraceEvent {
  return {
    ...e,
    id: randomUUID(),
    timestamp: new Date().toISOString(),
    allowed: e.decision === 'ALLOWED',
    mock: e.mock ?? isMockMode(),
  };
}

export function recordTrace(e: TraceInput): GovernanceTraceEvent {
  const event = buildTrace(e);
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

export function clearTraces(): number {
  const n = buffer.length;
  buffer.length = 0;
  return n;
}
