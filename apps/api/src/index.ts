import { randomUUID } from 'node:crypto';
import cors from 'cors';
import express from 'express';
import { DATAPACKS, ROLES, ROLE_DATAPACK_ALLOWLIST, type HealthResponse, type Role, type RoleAccess } from '@kintrace/shared';
import { PartialRunError, runHarness } from './harness.js';
import { getQueryAuditLog, addMemory } from './mekoClient.js';
import { mockAddLog, mockAuditLog } from './mockEngine.js';
import { loadState } from './state.js';
import { isMockMode, listTraces } from './traces.js';

const app = express();
const port = Number(process.env.PORT ?? 3001);
const isRole = (r: unknown): r is Role => typeof r === 'string' && (ROLES as readonly string[]).includes(r);

app.use(cors());
app.use(express.json());

app.get('/api/health', (_req, res) => {
  const body: HealthResponse = {
    status: 'ok',
    app: 'KinTrace',
    mockMode: isMockMode(),
    mekoConfigured: Boolean(process.env.MEKO_API_KEY),
    stateLoaded: loadState() !== null,
    llmConfigured: Boolean(process.env.GEMINI_API_KEY),
  };
  res.json(body);
});

app.get('/api/roles', (_req, res) => {
  const roles: RoleAccess[] = ROLES.map((role) => {
    const allowed = [...ROLE_DATAPACK_ALLOWLIST[role]];
    return { role, allowed, blocked: DATAPACKS.filter((d) => !allowed.includes(d)) };
  });
  res.json({ roles });
});

app.post('/api/chat', async (req, res) => {
  const { role, message } = req.body ?? {};
  if (!isRole(role) || typeof message !== 'string' || !message.trim()) {
    res.status(400).json({ error: 'Body must be { role, message }' });
    return;
  }
  try {
    res.json({ ...(await runHarness(role, message)), mockMode: isMockMode() });
  } catch (e) {
    if (e instanceof PartialRunError) {
      const code = e.kind === 'rate_limit' ? 429 : e.kind === 'timeout' ? 504 : 502;
      res.status(code).json({ error: e.message, runId: e.runId, role, traces: e.traces, mockMode: isMockMode() });
    } else {
      res.status(500).json({ error: e instanceof Error ? e.message : 'Internal error', traces: [] });
    }
  }
});
app.post('/api/logs', async (req, res) => {
  const { role, entry, category, datapack } = req.body ?? {};
  if (!isRole(role) || typeof entry !== 'string' || !entry.trim()) {
    res.status(400).json({ error: 'Body must be { role, entry, category? }' });
    return;
  }
  const dp = typeof datapack === 'string' && datapack ? datapack : 'daily-care-logs';
  const cat = typeof category === 'string' && category ? category : 'care-log';
  const runId = randomUUID();
  try {
    const r = isMockMode()
      ? mockAddLog(role, dp, entry, cat, runId)
      : await addMemory(role, dp, entry, { category: cat, author: role }, runId);
    if (r.blocked) res.status(403).json({ ok: false, reason: r.reason, trace: r.trace });
    else res.json({ ok: true, trace: r.trace });
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : 'Internal error' });
  }
});

app.get('/api/traces', (req, res) => {
  const role = req.query.role;
  if (role !== undefined && !isRole(role)) {
    res.status(400).json({ error: 'Unknown role' });
    return;
  }
  res.json({ traces: listTraces(role as Role | undefined) });
});

/** Meko's own search log, limited to the datapacks the given role may read. */
app.get('/api/traces/meko', async (req, res) => {
  const role = req.query.role;
  if (!isRole(role)) {
    res.status(400).json({ error: 'Query must include ?role=' });
    return;
  }
  const runId = randomUUID();
  try {
    const logs = [];
    for (const dp of ROLE_DATAPACK_ALLOWLIST[role]) {
      if (isMockMode()) {
        const r = mockAuditLog(role, dp, runId);
        if (!r.blocked) logs.push({ datapack: dp, rows: r.rows });
      } else {
        const r = await getQueryAuditLog(role, dp, runId);
        if (!r.blocked) logs.push({ datapack: dp, raw: r.text });
      }
    }
    res.json({ role, mockMode: isMockMode(), logs });
  } catch (e) {
    res.status(500).json({ error: e instanceof Error ? e.message : 'Internal error' });
  }
});

app.listen(port, () => console.log(`KinTrace API listening on http://localhost:${port} (mockMode=${isMockMode()})`));
