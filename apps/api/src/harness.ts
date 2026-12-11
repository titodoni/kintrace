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
}

const MAX_TURNS = 4;
const RETRY_DELAY_MS = 2000;
const LLM_TIMEOUT_MS = 50_000;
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
  constructor() {
    super('The AI service is rate limited right now. Please wait a few seconds and try again.');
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
const isTimeout = (e: unknown) => e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError' || /aborted|timed? ?out/i.test(e.message));

async function generate(ai: GoogleGenAI, contents: Content[], role: Role) {
  const req = () =>
    ai.models.generateContent({
      model: process.env.GEMINI_MODEL ?? 'gemini-flash-latest',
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
  try {
    return await once();
  } catch (e) {
    if (status(e) !== 429 && status(e) !== 503) throw e; // timeouts are not retried
    await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
    try {
      return await once();
    } catch (e2) {
      if (status(e2) === 429) throw new RateLimitError();
      throw e2;
    }
  }
}

export async function runHarness(role: Role, message: string): Promise<HarnessResult> {
  if (isMockMode()) return runMock(role, message); // fully offline: no LLM, no Meko

  if (!process.env.GEMINI_API_KEY) throw new Error('GEMINI_API_KEY is not set');
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY, httpOptions: { apiVersion: 'v1beta' } });
  const runId = randomUUID();
  const traces: GovernanceTraceEvent[] = [];
  const contents: Content[] = [{ role: 'user', parts: [{ text: message }] }];

  for (let turn = 0; turn < MAX_TURNS; turn++) {
    let res;
    try {
      res = await generate(ai, contents, role);
    } catch (e) {
      const kind = e instanceof RateLimitError ? 'rate_limit' : e instanceof LlmTimeoutError ? 'timeout' : 'error';
      throw new PartialRunError(kind, e instanceof Error ? e.message : 'AI call failed', runId, traces);
    }
    const calls = res.functionCalls ?? [];
    if (!calls.length) return { runId, role, reply: res.text ?? '', traces };

    const modelContent = res.candidates?.[0]?.content;
    if (modelContent) contents.push(modelContent);
    const parts: Part[] = [];
    for (const call of calls) {
      const response = await runTool(role, call.name ?? '', (call.args ?? {}) as Record<string, any>, runId, traces);
      parts.push({ functionResponse: { name: call.name, response } });
    }
    contents.push({ role: 'user', parts });
  }
  return { runId, role, reply: 'I could not finish within the allowed number of steps. Please rephrase.', traces };
}
