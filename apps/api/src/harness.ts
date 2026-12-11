import { randomUUID } from 'node:crypto';
import { GoogleGenAI, Type, type Content, type FunctionDeclaration, type Part } from '@google/genai';
import { DATAPACKS, type GovernanceTraceEvent, type Role } from '@kintrace/shared';
import { addMemory, searchDatapack } from './mekoClient.js';
import { isMockMode } from './traces.js';
import { runMock } from './mockEngine.js';

export interface HarnessResult {
  runId: string;
  role: Role;
  reply: string;
  traces: GovernanceTraceEvent[];
  /** LLM that produced the final reply (live mode only). */
  model?: string;
}

const MAX_TURNS = 4;
const RETRY_DELAY_MS = 2000;
const LLM_TIMEOUT_MS = 50_000;
const DEFAULT_429_WAIT_MS = 15_000;
const MAX_429_WAIT_MS = 35_000;
const RETRY_BUFFER_MS = 1500;
const DEMO_NOW = 'Day 4 (2026-12-04), morning shift';

export class LlmTimeoutError extends Error {
  constructor() {
    super('The AI service took too long to respond (50s). Please try again.');
  }
}

/** An LLM failure mid-run. Carries the traces collected so far so callers never lose the audit view. */
export class PartialRunError extends Error {
  constructor(public kind: 'rate_limit' | 'timeout' | 'error', message: string, public runId: string, public traces: GovernanceTraceEvent[]) {
    super(message);
  }
}

export class RateLimitError extends Error {
  constructor(message = 'The AI service is rate limited right now. Please wait a few seconds and try again.') {
    super(message);
  }
}

const COMMON = [
  'You are KinTrace, a home-care coordination assistant for the SYNTHETIC patient Pak Budi (74, post-stroke, bedridden, cared for at home).',
  `Current date and shift: ${DEMO_NOW}. Days 1-3 are history.`,
  'Synthetic data only. Not for clinical use. Say so when giving medical-looking advice.',
  'Use the tools to look things up and never invent patient facts. Search each datapack that is relevant to the question.',
  'If a tool returns blocked/ACCESS_DENIED, tell the user plainly that their role cannot access that information. Do not try to work around it or guess the content.',
  'Search each allowed datapack at most once per user question; do not repeat identical searches.',
  'Keep answers short and concrete.',
];

const ROLE_PROMPTS: Record<Role, string> = {
  caregiver:
    'ROLE: caregiver (ShiftGuard). You help the rotating home caregiver at shift start and during the shift. Check recent care logs for missed, late or conflicting doses, intake and diaper trends, and unauthorized OTC medication, then give clear do / do-not-do guidance and who to call. You may write care log entries.',
  pharmacist:
    'ROLE: pharmacist. You review medications, allergies and interactions, and reconcile what was actually taken against the active list. You work from pharmacy-meds.',
  clinical:
    'ROLE: clinical (CarePulse) for Dr. Hendra. Prepare concise clinical briefs by correlating care logs, medication records and clinical notes. Point out trends and red flags such as dehydration or kidney risk after a diuretic change.',
  billing:
    'ROLE: billing administrator. You answer cost, payroll and receipt questions from billing-admin. You are not allowed to see clinical, medication or care-log information and must never speculate about the patient\'s health.',
};

const systemPrompt = (role: Role) => [...COMMON, ROLE_PROMPTS[role]].join('\n');

const datapackEnum = [...DATAPACKS];
const tools: FunctionDeclaration[] = [
  {
    name: 'query_patient_context',
    description: 'Search stored context about Pak Budi in ONE datapack. The server enforces which datapacks each role may read.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        datapack: { type: Type.STRING, enum: datapackEnum, description: 'Datapack to search.' },
        query: { type: Type.STRING, description: 'What to look for.' },
      },
      required: ['datapack', 'query'],
    },
  },
  {
    name: 'log_care_entry',
    description: 'Write a new entry into a datapack. The server enforces which datapacks each role may write to.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        datapack: { type: Type.STRING, enum: datapackEnum, description: 'Datapack to write to.' },
        entry_text: { type: Type.STRING, description: 'The entry text.' },
        category: { type: Type.STRING, description: 'e.g. care-log, medication, observation.' },
      },
      required: ['datapack', 'entry_text'],
    },
  },
];

/** Executes a model tool call. All governance happens inside the mekoClient wrappers. */
async function runTool(role: Role, name: string, args: Record<string, any>, runId: string, traces: GovernanceTraceEvent[]) {
  try {
    if (name === 'query_patient_context') {
      const r = await searchDatapack(role, String(args.datapack ?? ''), String(args.query ?? ''), runId);
      traces.push(r.trace);
      return r.blocked ? { error: 'ACCESS_DENIED', blocked: true, reason: r.reason } : { results: r.text.slice(0, 6000) };
    }
    if (name === 'log_care_entry') {
      const r = await addMemory(role, String(args.datapack ?? ''), String(args.entry_text ?? ''), { category: String(args.category ?? 'care-log'), author: role }, runId);
      traces.push(r.trace);
      return r.blocked ? { error: 'ACCESS_DENIED', blocked: true, reason: r.reason } : { saved: true };
    }
    return { error: `Unknown tool ${name}` };
  } catch (e) {
    return { error: 'TOOL_FAILED', reason: e instanceof Error ? e.message : String(e) };
  }
}

const status = (e: unknown) => (e as { status?: number }).status;

/**
 * Gemini puts the wait time in error.details as a google.rpc.RetryInfo ({ retryDelay: "16s" }), not in a
 * Retry-After header. The SDK exposes the JSON body as the error message. Falls back to 15 s.
 */
function retryInfo(e: unknown): { secs?: number; perDay: boolean } {
  try {
    const body = JSON.parse((e as Error).message) as { error?: { details?: any[] } };
    const details = body.error?.details ?? [];
    const secs = parseFloat(details.find((d) => d?.retryDelay)?.retryDelay);
    const perDay = details.some((d) => d?.violations?.some((v: any) => /PerDay/i.test(v?.quotaId ?? '')));
    return { secs: Number.isFinite(secs) ? secs : undefined, perDay };
  } catch {
    return { perDay: false };
  }
}

/** A daily quota (or any wait longer than we can sit through) will not clear within one request, so do not retry. */
export function isQuotaExhausted(e: unknown): boolean {
  const { secs, perDay } = retryInfo(e);
  return perDay || (secs !== undefined && secs * 1000 > MAX_429_WAIT_MS);
}

function quotaMessage(e: unknown): string {
  const { secs } = retryInfo(e);
  const when = secs ? ` Try again in about ${secs >= 3600 ? `${Math.round(secs / 3600)} h` : `${Math.ceil(secs / 60)} min`}.` : '';
  return `The AI service's request quota is used up.${when}`;
}

export function retryDelayMs(e: unknown): number {
  try {
    const body = JSON.parse((e as Error).message) as { error?: { details?: { '@type'?: string; retryDelay?: string }[] } };
    const info = body.error?.details?.find((d) => d['@type']?.endsWith('RetryInfo') || d.retryDelay);
    const secs = info?.retryDelay ? parseFloat(info.retryDelay) : NaN; // "16s" or "16.5s"
    if (Number.isFinite(secs) && secs >= 0) return Math.min(secs * 1000 + RETRY_BUFFER_MS, MAX_429_WAIT_MS);
  } catch { /* not a JSON body */ }
  return DEFAULT_429_WAIT_MS;
}
const isTimeout = (e: unknown) => e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError' || /aborted|timed? ?out/i.test(e.message));

/** Models to try in order: GEMINI_MODEL, then GEMINI_FALLBACK_MODELS (comma separated). */
function modelChain(): string[] {
  const primary = process.env.GEMINI_MODEL ?? 'gemini-flash-latest';
  const extra = (process.env.GEMINI_FALLBACK_MODELS ?? '').split(',').map((m) => m.trim()).filter(Boolean);
  return [...new Set([primary, ...extra])];
}

/** Models whose daily quota is spent, with when to try them again. Avoids wasting a request on each call. */
const exhaustedUntil = new Map<string, number>();

async function generate(ai: GoogleGenAI, contents: Content[], role: Role) {
  let lastQuotaError: unknown;
  let lastUnavailable: unknown;

  for (const model of modelChain()) {
    if ((exhaustedUntil.get(model) ?? 0) > Date.now()) continue;

    const req = () =>
      ai.models.generateContent({
        model,
        contents,
        config: { systemInstruction: systemPrompt(role), tools: [{ functionDeclarations: tools }], abortSignal: AbortSignal.timeout(LLM_TIMEOUT_MS) },
      });
    const once = async () => {
      try {
        return await req();
      } catch (e) {
        if (isTimeout(e)) throw new LlmTimeoutError();
        throw e;
      }
    };
    const served = (res: Awaited<ReturnType<typeof req>>) => {
      console.log(`[llm] served by ${model}`);
      return { res, model };
    };
    const dailyQuota = (e: unknown) => {
      console.warn(`[llm] ${model}: daily quota exhausted, trying next model`);
      exhaustedUntil.set(model, Date.now() + (retryInfo(e).secs ?? 3600) * 1000);
      lastQuotaError = e;
    };

    try {
      return served(await once());
    } catch (e) {
      if (status(e) === 404) { // model retired or not available to this key: skip it for an hour
        console.warn(`[llm] ${model}: not available, trying next model`);
        exhaustedUntil.set(model, Date.now() + 3_600_000);
        lastUnavailable = e;
        continue;
      }
      if (status(e) !== 429 && status(e) !== 503) throw e; // timeouts are not retried
      if (status(e) === 429 && isQuotaExhausted(e)) { dailyQuota(e); continue; } // retrying this model cannot help
      await new Promise((r) => setTimeout(r, status(e) === 429 ? retryDelayMs(e) : RETRY_DELAY_MS));
      try {
        return served(await once());
      } catch (e2) {
        if (status(e2) === 429 && isQuotaExhausted(e2)) { dailyQuota(e2); continue; }
        if (status(e2) === 429) throw new RateLimitError();
        throw e2;
      }
    }
  }
  // Every model in the chain was skipped.
  if (!lastQuotaError && lastUnavailable) throw lastUnavailable;
  throw new RateLimitError(lastQuotaError ? quotaMessage(lastQuotaError) : "The AI service's request quota is used up. Please try again later.");
}

export async function runHarness(role: Role, message: string): Promise<HarnessResult> {
  if (isMockMode()) return runMock(role, message); // fully offline: no LLM, no Meko

  if (!process.env.GEMINI_API_KEY) throw new Error('GEMINI_API_KEY is not set');
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY, httpOptions: { apiVersion: 'v1beta' } });
  const runId = randomUUID();
  const traces: GovernanceTraceEvent[] = [];
  const contents: Content[] = [{ role: 'user', parts: [{ text: message }] }];
  let model: string | undefined;

  for (let turn = 0; turn < MAX_TURNS; turn++) {
    let res;
    try {
      ({ res, model } = await generate(ai, contents, role));
    } catch (e) {
      const kind = e instanceof RateLimitError ? 'rate_limit' : e instanceof LlmTimeoutError ? 'timeout' : 'error';
      throw new PartialRunError(kind, e instanceof Error ? e.message : 'AI call failed', runId, traces);
    }
    const calls = res.functionCalls ?? [];
    if (!calls.length) return { runId, role, reply: res.text ?? '', traces, model };

    const modelContent = res.candidates?.[0]?.content;
    if (modelContent) contents.push(modelContent);
    const parts: Part[] = [];
    for (const call of calls) {
      const response = await runTool(role, call.name ?? '', (call.args ?? {}) as Record<string, any>, runId, traces);
      parts.push({ functionResponse: { name: call.name, response } });
    }
    contents.push({ role: 'user', parts });
  }
  return { runId, role, reply: 'I could not finish within the allowed number of steps. Please rephrase.', traces, model };
}
