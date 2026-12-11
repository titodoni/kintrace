import type { GovernanceTraceEvent, Role, TraceTool } from '@kintrace/shared';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { validateAccess } from './governance.js';
import { getDatapackRef } from './state.js';
import { blockedTrace, buildTrace, recordTrace } from './traces.js';
import type { Datapack } from '@kintrace/shared';

export type Blocked = { blocked: true; reason: string; trace: GovernanceTraceEvent };
export type Allowed<T> = { blocked: false; trace: GovernanceTraceEvent } & T;

let client: Promise<Client> | undefined;

function connect(): Promise<Client> {
  if (client) return client;
  const key = process.env.MEKO_API_KEY;
  if (!key) throw new Error('MEKO_API_KEY is not set');
  const c = new Client({ name: 'kintrace-api', version: '0.2.0' });
  client = c
    .connect(
      new StreamableHTTPClientTransport(new URL(process.env.MEKO_MCP_URL ?? 'https://mcp.mekodata.ai/mcp'), {
        requestInit: { headers: { Authorization: `Bearer ${key}`, 'X-API-Key': key } },
      }),
    )
    .then(() => c)
    .catch((e) => {
      client = undefined; // allow a later retry
      throw e;
    });
  return client;
}

let searchesUsed = 0;

async function callMeko(name: string, args: Record<string, unknown>): Promise<string> {
  // Optional hard cap on live context_search calls (protects Free-tier quota), e.g. MEKO_MAX_SEARCHES=3
  if (name === 'context_search' && process.env.MEKO_MAX_SEARCHES && ++searchesUsed > Number(process.env.MEKO_MAX_SEARCHES)) {
    throw new Error(`MEKO_MAX_SEARCHES=${process.env.MEKO_MAX_SEARCHES} reached; search not sent`);
  }
  const res: any = await (await connect()).callTool({ name, arguments: args });
  const text: string = res.content?.find((c: any) => c.type === 'text')?.text ?? '';
  let parsed: any;
  try { parsed = JSON.parse(text); } catch { /* plain text */ }
  if (res.isError || parsed?.error) throw new Error(`${name}: ${text.slice(0, 300)}`);
  return text;
}

/** Text-bearing fields seen across Meko's memory, knowledge-base and conversation results. */
const TEXT_FIELDS = ['memory', 'text', 'content', 'chunk', 'chunk_text', 'snippet', 'document', 'data', 'answer', 'output', 'input'] as const;
const BUCKETS = ['results', 'memory', 'knowledge_base', 'conversation', 'promoted_memories'] as const;

/**
 * context_search returns { results: { memory, knowledge_base, conversation } }. Live check: promoted memories are
 * NOT returned by context_search, so searchDatapack appends them (from memory_get_all) as `promoted_memories`.
 * Walk every bucket, plus any other shape, and pull out snippets and ids.
 */
export function summarize(text: string): { snippets: string[]; mekoIds: string[] } {
  const snippets: string[] = [];
  const ids = new Set<string>();
  const seen = new Set<unknown>();
  const take = (o: Record<string, any>) => {
    const field = TEXT_FIELDS.find((f) => typeof o[f] === 'string' && o[f].trim());
    if (!field) return;
    const body: string = o[field];
    if (!snippets.includes(body.slice(0, 160))) snippets.push(body.slice(0, 160));
    for (const k of ['id', 'memory_id', 'document_id', 'doc_id', 'chunk_id', 'source_id']) {
      if (typeof o[k] === 'string') ids.add(o[k]);
    }
  };
  const walk = (n: unknown) => {
    if (!n || typeof n !== 'object' || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) return n.forEach(walk);
    const o = n as Record<string, any>;
    take(o);
    for (const b of BUCKETS) if (o[b] !== undefined) walk(o[b]);
    Object.values(o).forEach(walk);
  };
  try { walk(JSON.parse(text)); } catch { /* not JSON */ }
  return { snippets: snippets.slice(0, 12), mekoIds: [...ids].slice(0, 12) };
}

/** Runs one governed Meko call. validateAccess runs FIRST; on denial Meko is never contacted. */
async function governed<T extends object>(
  role: Role, datapackKey: string, tool: TraceTool, runId: string, query: string | undefined,
  exec: (dp: Datapack) => Promise<{ text: string; extra: T }>,
  recordAllowed = true, // false: ALLOWED events are not added to the audit feed (BLOCKED always are)
): Promise<Blocked | Allowed<T & { text: string }>> {
  const verdict = validateAccess(role, datapackKey);
  if (!verdict.allowed) {
    return { blocked: true, reason: verdict.reason, trace: blockedTrace(role, datapackKey, tool, verdict.reason, runId, query) };
  }
  const started = Date.now();
  try {
    const { text, extra } = await exec(datapackKey as Datapack);
    const { snippets, mekoIds } = summarize(text);
    const trace = (recordAllowed ? recordTrace : buildTrace)({
      runId, role, requestedDatapack: datapackKey, decision: 'ALLOWED', reason: verdict.reason, tool, query,
      latencyMs: Date.now() - started, snippets, mekoIds, mock: false,
    });
    return { blocked: false, trace, text, ...extra };
  } catch (e) {
    if (recordAllowed) {
      recordTrace({
        runId, role, requestedDatapack: datapackKey, decision: 'ALLOWED', reason: verdict.reason, tool, query,
        latencyMs: Date.now() - started, error: e instanceof Error ? e.message : String(e), mock: false,
      });
    }
    throw e;
  }
}

export const searchDatapack = (role: Role, datapackKey: string, query: string, runId: string) =>
  governed(role, datapackKey, 'context_search', runId, query, async (dp) => {
    const ref = getDatapackRef(dp);
    const agent_id = `${role}-agent`;
    const [search, promoted] = await Promise.all([
      callMeko('context_search', { query, prompt: query, ...ref, agent_id, limit: 6 }),
      // Promoted memories live in the KB promoted collection and do not surface in context_search. Listing is not a search.
      callMeko('memory_get_all', { ...ref, agent_id, promoted: true, page_size: 20 }).catch(() => ''),
    ]);
    let merged: unknown = search;
    try {
      const j = JSON.parse(search);
      const pm = promoted ? (JSON.parse(promoted) as { promoted_memories?: unknown[] }).promoted_memories : undefined;
      merged = pm?.length ? { ...j, promoted_memories: pm } : j;
    } catch { /* keep raw text */ }
    return { text: typeof merged === 'string' ? merged : JSON.stringify(merged), extra: {} };
  });

export const addMemory = (role: Role, datapackKey: string, text: string, metadata: Record<string, unknown>, runId: string) =>
  governed(role, datapackKey, 'memory_add', runId, text, async (dp) => ({
    text: await callMeko('memory_add', {
      text, ...getDatapackRef(dp), agent_id: `${role}-agent`, run_id: runId,
      metadata: JSON.stringify({ ...metadata, role, runId, synthetic: true }),
    }),
    extra: {},
  }));

/** Meko's own search log for a datapack. Same allowlist applies, so a role only sees logs of datapacks it may read. */
export const getQueryAuditLog = (role: Role, datapackKey: string, runId = 'audit-view') =>
  governed(role, datapackKey, 'selflearning_query_log', runId, undefined, async (dp) => ({
    text: await callMeko('selflearning_query_log', { ...getDatapackRef(dp), band: 'all', last: '7d' }),
    extra: {},
  }), false);
