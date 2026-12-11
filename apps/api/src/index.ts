import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { DATAPACKS, ROLES, ROLE_DATAPACK_ALLOWLIST, type HealthResponse, type Role, type RoleAccess } from '@kintrace/shared';
import { PartialRunError, runHarness } from './harness.js';
import { getQueryAuditLog, addMemory } from './mekoClient.js';
import { mockAddLog, mockAuditLog } from './mockEngine.js';
import { loadState } from './state.js';
import { clearTraces, isMockMode, listTraces } from './traces.js';

// Load .env when present (local runs). On Hostinger the variables come from hPanel instead.
try { process.loadEnvFile(fileURLToPath(new URL('../../../.env', import.meta.url))); } catch { /* no .env file */ }

const isProd = process.env.NODE_ENV === 'production';
const app = express();
app.set('trust proxy', 1); // Hostinger sits behind a reverse proxy; needed for per-IP rate limiting
const port = Number(process.env.PORT ?? 3001);
const isRole = (r: unknown): r is Role => typeof r === 'string' && (ROLES as readonly string[]).includes(r);

// Public-demo guardrail: stop bots and visitors from draining Gemini or Meko quota.
const makeLimiter = (max: number) =>
  rateLimit({
    windowMs: 15 * 60_000,
    limit: max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many requests from this address. Please wait a few minutes and try again.' },
  });
// Chat and log writes spend Gemini and Meko quota, so they share one tight per-IP budget.
const limit = makeLimiter(Number(process.env.RATE_LIMIT_MAX ?? (isProd ? 30 : 200)));
const clearLimit = makeLimiter(60);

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

app.post('/api/chat', limit, async (req, res) => {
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
app.post('/api/logs', limit, async (req, res) => {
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

/** Empties the in-memory audit feed so demo takes can start clean. Disable with ALLOW_TRACE_CLEAR=false. */
app.post('/api/traces/clear', clearLimit, (_req, res) => {
  if (process.env.ALLOW_TRACE_CLEAR === 'false') {
    res.status(403).json({ error: 'Clearing the audit feed is disabled.' });
    return;
  }
  res.json({ ok: true, cleared: clearTraces() });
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

app.use('/api', (_req, res) => { res.status(404).json({ error: 'Not found' }); });

// Single-server mode: serve the built React app next to the API.
const webDist = fileURLToPath(new URL('../../web/dist', import.meta.url));
if (isProd || existsSync(`${webDist}/index.html`)) {
  app.use(express.static(webDist));
  app.get(/^(?!\/api\/).*/, (_req, res) => { res.sendFile(`${webDist}/index.html`); });
}

app.listen(port, () => console.log(`KinTrace listening on http://localhost:${port} (mockMode=${isMockMode()}, env=${process.env.NODE_ENV ?? 'development'})`));
