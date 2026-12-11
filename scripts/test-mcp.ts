import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const url = process.env.MEKO_MCP_URL ?? 'https://mcp.mekodata.ai/mcp';
const key = process.env.MEKO_API_KEY;

if (!key) {
  console.log('MEKO_API_KEY is not set. Add it to .env (see .env.example) and re-run. Skipping handshake.');
  process.exit(0);
}

const client = new Client({ name: 'kintrace-test-mcp', version: '0.1.0' });
const transport = new StreamableHTTPClientTransport(new URL(url), {
  requestInit: { headers: { Authorization: `Bearer ${key}`, 'X-API-Key': key } },
});

try {
  await client.connect(transport);
  const { tools } = await client.listTools();
  console.log(`Connected to ${url}. ${tools.length} tools:`);
  for (const t of tools) console.log(`- ${t.name}${t.description ? `: ${t.description}` : ''}`);
} catch (err) {
  console.error('MCP handshake failed:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await client.close().catch(() => {});
}
