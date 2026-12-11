/**
 * Idempotent seeder for the synthetic "Pak Budi" dataset.
 * SYNTHETIC DATA ONLY. Usage: npm run seed:dry | npm run seed
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { DATAPACKS, type Datapack } from '@kintrace/shared';
import { AGENTS, KB_FILES, SEED_MEMORIES } from '../data/seed-memories';

const DRY = process.argv.includes('--dry-run');
const STATE_FILE = '.kintrace-state.json';
const FREE_TIER_DATAPACK_CAP = 5;
const POLL_MS = 10_000;
const POLL_TIMEOUT_MS = 5 * 60_000;
const dpName = (d: Datapack) => `kintrace-${d}`;

interface State {
  seededAt?: string;
  bootstrapConversationId?: string;
  datapackIds: Partial<Record<Datapack, string>>;
  conversationIds: Partial<Record<Datapack, string>>;
  documents: Record<string, { key: string; state: string }>;
  memories: Record<string, { id?: string; promoted: boolean }>;
}

const state: State = existsSync(STATE_FILE)
  ? (JSON.parse(readFileSync(STATE_FILE, 'utf8')) as State)
  : { datapackIds: {}, conversationIds: {}, documents: {}, memories: {} };
const save = () => writeFileSync(STATE_FILE, JSON.stringify(state, null, 2) + '\n');

// ---------- dry run ----------
if (DRY) {
  console.log('KinTrace seed plan (DRY RUN: no MCP calls are made)\n');
  console.log(`State file: ${existsSync(STATE_FILE) ? `${STATE_FILE} found, completed steps will be skipped` : `${STATE_FILE} not found (fresh run)`}`);
  console.log('\n1. Bootstrap conversation (session_id "kintrace-bootstrap"). Needed because datapack_list requires a conversation_id.');
  console.log(`2. datapack_list, then datapack_create only for missing names (free-tier cap: ${FREE_TIER_DATAPACK_CAP} datapacks incl. the default one):`);
  for (const d of DATAPACKS) console.log(`   - ${dpName(d)}  ${state.datapackIds[d] ? `(known: ${state.datapackIds[d]})` : '(reuse if present, else create)'}`);
  console.log('3. conversation_create per datapack (stable session_id "kintrace-seed-<datapack>", so reruns reuse them)');
  console.log('4. Knowledge base uploads (SHA-256, first 3072 bytes as head, multipart POST to presigned URL, poll status):');
  for (const k of KB_FILES) {
    const buf = readFileSync(k.file);
    console.log(`   - ${k.file} -> ${dpName(k.datapack)}  (${buf.length} bytes, sha256 ${createHash('sha256').update(buf).digest('hex').slice(0, 12)}...)`);
  }
  console.log(`5. memory_add x${SEED_MEMORIES.length}:`);
  for (const d of DATAPACKS) {
    const ms = SEED_MEMORIES.filter((m) => m.datapack === d);
    console.log(`   - ${dpName(d)} (agent ${AGENTS[d]}): ${ms.length} memories`);
    for (const m of ms) console.log(`       [${m.key}] day ${m.metadata.day} ${m.metadata.category}${m.promote ? '  PROMOTE' : ''}`);
  }
  const promo = SEED_MEMORIES.filter((m) => m.promote);
  console.log(`6. memory_promote for ${promo.length} memories: ${promo.map((m) => m.key).join(', ')}`);
  console.log(`7. Write ${STATE_FILE} (datapackIds, conversationIds, seededAt)`);
  process.exit(0);
}

// ---------- live run ----------
const key = process.env.MEKO_API_KEY;
if (!key) {
  console.error('MEKO_API_KEY is not set. Aborting.');
  process.exit(1);
}
const client = new Client({ name: 'kintrace-seeder', version: '0.1.0' });
await client.connect(
  new StreamableHTTPClientTransport(new URL(process.env.MEKO_MCP_URL ?? 'https://mcp.mekodata.ai/mcp'), {
    requestInit: { headers: { Authorization: `Bearer ${key}`, 'X-API-Key': key } },
  }),
);

async function call(name: string, args: Record<string, unknown>): Promise<any> {
  const res: any = await client.callTool({ name, arguments: args });
  const text: string = res.content?.find((c: any) => c.type === 'text')?.text ?? '';
  let data: any;
  try { data = JSON.parse(text); } catch { data = { raw: text }; }
  if (res.isError || (data && typeof data === 'object' && data.error)) {
    throw new Error(`${name} failed: ${text.slice(0, 400)}`);
  }
  return data;
}

/** Collect every object in a JSON tree (response shapes are not documented). */
function objects(node: unknown, out: any[] = []): any[] {
  if (Array.isArray(node)) node.forEach((n) => objects(n, out));
  else if (node && typeof node === 'object') {
    out.push(node);
    Object.values(node).forEach((v) => objects(v, out));
  }
  return out;
}
const idOf = (o: any): string | undefined => o?.id ?? o?.conversation_id ?? o?.datapack_id;
const metaOf = (o: any): any => {
  const m = o?.metadata;
  if (typeof m === 'string') { try { return JSON.parse(m); } catch { return {}; } }
  return m ?? {};
};

try {
  // 1. bootstrap conversation
  if (!state.bootstrapConversationId) {
    const r = await call('conversation_create', { session_id: 'kintrace-bootstrap', title: 'KinTrace seeder bootstrap', agent_id: 'kintrace-seeder' });
    state.bootstrapConversationId = idOf(r) ?? idOf(objects(r).find((o) => idOf(o)));
    if (!state.bootstrapConversationId) throw new Error(`Could not read conversation id from ${JSON.stringify(r).slice(0, 300)}`);
    save();
  }
  const boot = state.bootstrapConversationId;

  // 2. datapacks: list first, create only the missing ones
  const listed = await call('datapack_list', { conversation_id: boot, limit: 100 });
  const existing = objects(listed).filter((o) => typeof o.name === 'string' && idOf(o));
  const byName = new Map<string, string>(existing.map((o) => [o.name as string, idOf(o)!]));
  const missing = DATAPACKS.filter((d) => !byName.has(dpName(d)));
  if (byName.size + missing.length > FREE_TIER_DATAPACK_CAP) {
    throw new Error(`Free-tier cap: ${byName.size} datapacks exist, creating ${missing.length} more would exceed ${FREE_TIER_DATAPACK_CAP}. Aborting.`);
  }
  for (const d of DATAPACKS) {
    let id = byName.get(dpName(d));
    if (id) console.log(`reuse datapack ${dpName(d)} (${id})`);
    else {
      const r = await call('datapack_create', { name: dpName(d), description: `KinTrace synthetic data: ${d}. SYNTHETIC DATA ONLY.`, conversation_id: boot });
      id = r.datapack_id ?? r.id ?? idOf(objects(r).find((o) => idOf(o)));
      if (!id) throw new Error(`Could not read datapack id from ${JSON.stringify(r).slice(0, 300)}`);
      console.log(`created datapack ${dpName(d)} (${id})`);
    }
    state.datapackIds[d] = id;
    save();
  }

  // 3. one seed conversation per datapack (session_id dedups on rerun)
  for (const d of DATAPACKS) {
    const r = await call('conversation_create', { session_id: `kintrace-seed-${d}`, title: `Seed: ${d}`, agent_id: AGENTS[d], datapack_id: state.datapackIds[d] });
    state.conversationIds[d] = idOf(r) ?? idOf(objects(r).find((o) => idOf(o)));
    save();
  }

  // 4. knowledge base documents
  for (const { file, datapack } of KB_FILES) {
    if (state.documents[file]?.state === 'indexed') { console.log(`skip ${file} (indexed)`); continue; }
    const buf = readFileSync(file);
    const up = await call('knowledgebase_upload_document', {
      filename: file.split('/').pop(),
      size: buf.length,
      content_hash: createHash('sha256').update(buf).digest('hex'),
      content_head_base64: buf.subarray(0, 3072).toString('base64'),
      conversation_id: state.conversationIds[datapack],
      datapack_id: state.datapackIds[datapack],
      agent_id: AGENTS[datapack],
    });
    const docKey: string = up.key;
    if (!up.already_uploaded && up.url) {
      const form = new FormData();
      for (const [k, v] of Object.entries(up.fields ?? {})) form.append(k, String(v));
      form.append('file', new Blob([buf]), file.split('/').pop());
      const put = await fetch(up.url, { method: 'POST', body: form });
      if (!put.ok) throw new Error(`S3 upload of ${file} failed: ${put.status} ${(await put.text()).slice(0, 200)}`);
    }
    state.documents[file] = { key: docKey, state: 'uploaded' };
    save();
    const start = Date.now();
    for (;;) {
      const s = await call('knowledgebase_document_status', {
        document_key: docKey, conversation_id: state.conversationIds[datapack], datapack_id: state.datapackIds[datapack],
      });
      const st = String(s.state ?? s.status ?? '').toLowerCase();
      console.log(`  ${file}: ${st || JSON.stringify(s).slice(0, 120)}`);
      if (/index(ed)?$|ready|complete|done/.test(st) && !/ing$/.test(st)) { state.documents[file]!.state = 'indexed'; save(); break; }
      if (/fail|error/.test(st)) throw new Error(`Indexing failed for ${file}: ${JSON.stringify(s)}`);
      if (Date.now() - start > POLL_TIMEOUT_MS) throw new Error(`Timed out waiting for ${file} to index`);
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
  }

  // 5. memories (skip anything already recorded in state or found in Meko by seedKey)
  const remote = new Map<string, string>(); // seedKey -> memory id
  for (const d of DATAPACKS) {
    for (const promoted of [false, true]) {
      const r = await call('memory_get_all', { conversation_id: state.conversationIds[d], datapack_id: state.datapackIds[d], agent_id: AGENTS[d], promoted, page_size: 100 });
      for (const o of objects(r)) { const k = metaOf(o).seedKey; if (k && o.id) remote.set(k, o.id); }
    }
  }
  for (const m of SEED_MEMORIES) {
    const rec = (state.memories[m.key] ??= { promoted: false });
    rec.id ??= remote.get(m.key);
    if (rec.id) { console.log(`skip memory ${m.key} (exists)`); continue; }
    const r = await call('memory_add', {
      text: m.text,
      conversation_id: state.conversationIds[m.datapack],
      datapack_id: state.datapackIds[m.datapack],
      agent_id: m.agent_id,
      metadata: JSON.stringify({ ...m.metadata, seedKey: m.key, datapack: m.datapack, synthetic: true }),
    });
    rec.id = objects(r).map((o) => o.id).find((x) => typeof x === 'string');
    save();
    console.log(`added memory ${m.key} ${rec.id ?? '(id not returned; will resolve on next run)'}`);
  }

  // 6. promote
  for (const m of SEED_MEMORIES.filter((x) => x.promote)) {
    const rec = state.memories[m.key]!;
    if (rec.promoted || !rec.id) { console.log(`skip promote ${m.key} (${rec.promoted ? 'already promoted' : 'no id yet'})`); continue; }
    await call('memory_promote', { conversation_id: state.conversationIds[m.datapack], memory_ids: [rec.id], datapack_id: state.datapackIds[m.datapack], agent_id: m.agent_id });
    rec.promoted = true;
    save();
    console.log(`promoted ${m.key}`);
  }

  state.seededAt = new Date().toISOString();
  save();
  console.log(`\nDone. Mapping written to ${STATE_FILE}`);
} finally {
  await client.close().catch(() => {});
}
