import { existsSync, readFileSync } from 'node:fs';
import { DATAPACKS, type Datapack } from '@kintrace/shared';

export interface MekoState {
  datapackIds: Record<Datapack, string>;
  conversationIds: Record<Datapack, string>;
}

const STATE_PATH = new URL('../../../.kintrace-state.json', import.meta.url);

function parse(raw: string): MekoState | null {
  try {
    const j = JSON.parse(raw);
    const ok = DATAPACKS.every((d) => typeof j?.datapackIds?.[d] === 'string' && typeof j?.conversationIds?.[d] === 'string');
    return ok ? { datapackIds: j.datapackIds, conversationIds: j.conversationIds } : null;
  } catch {
    return null;
  }
}

let cached: MekoState | null | undefined;

/** MEKO_STATE_JSON (deploys) wins over .kintrace-state.json (local). Returns null when neither is usable. */
export function loadState(): MekoState | null {
  if (cached !== undefined) return cached;
  if (process.env.MEKO_STATE_JSON) cached = parse(process.env.MEKO_STATE_JSON);
  else if (existsSync(STATE_PATH)) cached = parse(readFileSync(STATE_PATH, 'utf8'));
  else cached = null;
  return cached;
}

export function getDatapackRef(key: Datapack): { datapack_id: string; conversation_id: string } {
  const s = loadState();
  if (!s) throw new Error('Meko state not found. Run `npm run seed` or set MEKO_STATE_JSON.');
  return { datapack_id: s.datapackIds[key], conversation_id: s.conversationIds[key] };
}
