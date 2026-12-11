// One-off: saves inputSchema for selected Meko tools. Only calls listTools(); no search/create calls.
import { mkdirSync, writeFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const url = process.env.MEKO_MCP_URL ?? 'https://mcp.mekodata.ai/mcp';
const key = process.env.MEKO_API_KEY;
if (!key) {
  console.log('MEKO_API_KEY is not set. Skipping.');
  process.exit(0);
}

const WANTED = new Set([
  'datapack_create', 'datapack_list', 'datapack_describe', 'datapack_share',
  'knowledgebase_upload_document', 'knowledgebase_document_status', 'knowledgebase_search',
  'memory_add', 'memory_search', 'memory_get_all', 'memory_promote',
  'context_search', 'selflearning_query_log',
  'conversation_create', 'conversation_list', 'conversation_add_message',
]);
const keep = (n: string) => WANTED.has(n) || /trace|audit|log/i.test(n);

const client = new Client({ name: 'kintrace-dump-schemas', version: '0.1.0' });
await client.connect(
  new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: { Authorization: `Bearer ${key}`, 'X-API-Key': key } },
  }),
);
try {
  const { tools } = await client.listTools();
  const picked = tools.filter((t) => keep(t.name));
  const missing = [...WANTED].filter((n) => !tools.some((t) => t.name === n));
  const out = Object.fromEntries(
    picked.map((t) => [t.name, { description: t.description, inputSchema: t.inputSchema }]),
  );
  mkdirSync('docs', { recursive: true });
  writeFileSync('docs/meko-schemas.json', JSON.stringify(out, null, 2) + '\n');

  for (const t of picked) {
    const s = t.inputSchema as { properties?: Record<string, any>; required?: string[] };
    const req = new Set(s.required ?? []);
    console.log(`\n${t.name}`);
    for (const [p, def] of Object.entries(s.properties ?? {})) {
      const type = def.type ?? (def.anyOf ? def.anyOf.map((a: any) => a.type).join('|') : '?');
      const extra = def.enum ? ` enum(${def.enum.join(',')})` : def.default !== undefined ? ` default=${JSON.stringify(def.default)}` : '';
      console.log(`  ${req.has(p) ? '*' : ' '} ${p}: ${type}${extra}`);
    }
  }
  console.log(`\nSaved ${picked.length} tools to docs/meko-schemas.json. (* = required)`);
  if (missing.length) console.log('Not found:', missing.join(', '));
} finally {
  await client.close().catch(() => {});
}
