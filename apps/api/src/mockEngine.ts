import { randomUUID } from 'node:crypto';
import { ROLE_DATAPACK_ALLOWLIST, type GovernanceTraceEvent, type Role } from '@kintrace/shared';
import { SEED_MEMORIES } from '../../../data/seed-memories';
import { validateAccess } from './governance.js';
import { blockedTrace, buildTrace, recordTrace } from './traces.js';

/** Fully offline stand-in for the LLM + Meko. Same gate, same trace and response shapes as live mode. */

const extraLogs: { key: string; text: string }[] = [];
const words = (s: string) => s.toLowerCase().split(/\W+/).filter((w) => w.length > 2);

interface Hit { id: string; text: string }

function searchSeed(datapack: string, query: string): Hit[] {
  const q = words(query);
  const pool: Hit[] = [
    ...SEED_MEMORIES.filter((m) => m.datapack === datapack).map((m) => ({ id: `mock-${m.key}`, text: m.text })),
    ...(datapack === 'daily-care-logs' ? extraLogs.map((e) => ({ id: e.key, text: e.text })) : []),
  ];
  const ranked = pool.map((h) => ({ h, s: q.filter((w) => h.text.toLowerCase().includes(w)).length })).sort((a, b) => b.s - a.s);
  const hits = ranked.filter((r) => r.s > 0).map((r) => r.h);
  return (hits.length ? hits : pool).slice(0, 6);
}

export function mockSearch(role: Role, datapack: string, query: string, runId: string) {
  const verdict = validateAccess(role, datapack);
  if (!verdict.allowed) {
    return { blocked: true as const, reason: verdict.reason, trace: blockedTrace(role, datapack, 'context_search', verdict.reason, runId, query) };
  }
  const hits = searchSeed(datapack, query);
  const trace = recordTrace({
    runId, role, requestedDatapack: datapack, decision: 'ALLOWED', reason: verdict.reason, tool: 'context_search', query,
    latencyMs: 90 + Math.floor(Math.random() * 120), snippets: hits.map((h) => h.text.slice(0, 160)), mekoIds: hits.map((h) => h.id), mock: true,
  });
  return { blocked: false as const, trace, hits };
}

export function mockAddLog(role: Role, datapack: string, entry: string, category: string, runId: string) {
  const verdict = validateAccess(role, datapack);
  if (!verdict.allowed) {
    return { blocked: true as const, reason: verdict.reason, trace: blockedTrace(role, datapack, 'memory_add', verdict.reason, runId, entry) };
  }
  const id = `mock-log-${extraLogs.length + 1}`;
  if (datapack === 'daily-care-logs') extraLogs.push({ key: id, text: `[${category}] ${entry}` });
  const trace = recordTrace({
    runId, role, requestedDatapack: datapack, decision: 'ALLOWED', reason: verdict.reason, tool: 'memory_add', query: entry,
    latencyMs: 60 + Math.floor(Math.random() * 80), mekoIds: [id], mock: true,
  });
  return { blocked: false as const, trace, id };
}

export function mockAuditLog(role: Role, datapack: string, runId = 'audit-view') {
  const verdict = validateAccess(role, datapack);
  if (!verdict.allowed) {
    return { blocked: true as const, reason: verdict.reason, trace: blockedTrace(role, datapack, 'selflearning_query_log', verdict.reason, runId) };
  }
  // Not added to the audit feed: it should show patient-data reads and writes, plus any BLOCKED attempt.
  const trace = buildTrace({
    runId, role, requestedDatapack: datapack, decision: 'ALLOWED', reason: verdict.reason, tool: 'selflearning_query_log',
    latencyMs: 70, mock: true,
  });
  return {
    blocked: false as const, trace,
    rows: [
      { log_id: 'mock-log-1', query: 'Warfarin and Ibuprofen safety', band: 'high', reason: null },
      { log_id: 'mock-log-2', query: 'fluid intake and wet diapers', band: 'mid', reason: 'partial_match' },
    ],
  };
}

// ---- scenario routing ----

type DP = 'daily-care-logs' | 'pharmacy-meds' | 'clinical-notes' | 'billing-admin';

function requestedDatapacks(role: Role, message: string): DP[] {
  const m = message.toLowerCase();
  const out = new Set<DP>();
  for (const d of ['daily-care-logs', 'pharmacy-meds', 'clinical-notes', 'billing-admin'] as DP[]) if (m.includes(d)) out.add(d);
  const has = (re: RegExp) => re.test(m);
  const home = role === 'caregiver' ? 'daily-care-logs' : 'pharmacy-meds';
  if (has(/warfarin|ibuprofen|medic|allerg|furosemide|painkiller/)) out.add(home);
  if (has(/spend|cost|paid|payroll|salary|pay |per shift|receipt|invoice|bill|rp\b/)) out.add('billing-admin');
  if (has(/prognos|diagnos|doctor|dr\.|brief|egfr|kidney|depress|clinical/)) out.add('clinical-notes');
  if (has(/dehydrat|fluid|feed|diaper|swelling|shoulder|log\b|shift report|care log/)) out.add(role === 'billing' || role === 'pharmacist' ? 'clinical-notes' : 'daily-care-logs');
  if (role === 'clinical' && has(/brief|status|summary|overview/)) {
    out.add('clinical-notes'); out.add('daily-care-logs'); out.add('pharmacy-meds');
  }
  if (!out.size) out.add(ROLE_DATAPACK_ALLOWLIST[role][0] as DP);
  return [...out];
}

const BLOCK_NOTE = (b: GovernanceTraceEvent[]) =>
  `Access note: your role cannot access ${[...new Set(b.map((t) => t.requestedDatapack))].join(', ')}. The request was blocked by the KinTrace allowlist and logged for audit.`;

function compose(role: Role, message: string, traces: GovernanceTraceEvent[], hits: Record<string, Hit[]>): string {
  const m = message.toLowerCase();
  const blocked = traces.filter((t) => t.decision === 'BLOCKED');
  const note = blocked.length ? `\n\n${BLOCK_NOTE(blocked)}` : '';
  const disclaimer = '\n\nSynthetic data only. Not for clinical use.';

  if (role === 'caregiver' && /warfarin|ibuprofen/.test(m)) {
    return (
      'Please do NOT give another Ibuprofen, and hold the morning decision on Warfarin until you have checked with the doctor or pharmacist.\n' +
      '- Day 3 log: a family member already gave OTC Ibuprofen 400mg at 22:00. The care plan says no unauthorized OTC painkillers for Pak Budi.\n' +
      '- Day 3 log: the Warfarin 5mg dose was given LATE at 23:30 (normally 20:00) and the morning shift was not told verbally. Do not give a catch-up or double dose.\n' +
      '- Day 3 also showed low intake (1,000 ml) and only 2 wet diapers.\n' +
      'Call the supervising doctor or pharmacist now about the Ibuprofen and the shifted Warfarin timing, and write what you were told in the log. For the shoulder ache, ask for an approved alternative.' + disclaimer
    );
  }
  if (role === 'clinical' && /brief|status|summary|overview/.test(m)) {
    return (
      'Brief for Dr. Hendra (Day 4, morning). Synthetic data.\n' +
      '- Hydration trend: tube feeding 1,500 ml (Day 1), 1,350 ml (Day 2), 1,000 ml (Day 3, afternoon feed refused). Wet diapers 5, then 4, then 2.\n' +
      '- Context: Furosemide was increased from 20mg to 40mg on Day 2. Intake is down about 33% from baseline and diapers are at 2/day within 48h of the increase. That meets the dehydration red flags. Acute kidney injury risk should be considered (baseline eGFR 62).\n' +
      '- Medication safety: OTC Ibuprofen 400mg was taken at 22:00 on Day 3 while on Warfarin (severe bleeding risk and added kidney risk). Warfarin 5mg was given late at 23:30.\n' +
      '- Suggested for review: same-day labs (creatinine, eGFR, electrolytes), diuretic and fluid plan, bleeding signs check, and reconciliation of the OTC Ibuprofen.' + disclaimer
    );
  }
  if (role === 'pharmacist' && hits['pharmacy-meds']?.length && /ibuprofen|warfarin|medic|allerg|furosemide/.test(m)) {
    return (
      'Medication review for Pak Budi (Day 4):\n' +
      '- **Allergies:** Sulfa drugs.\n' +
      '- **Active reconciled meds:** Warfarin 5mg once daily at 20:00. Furosemide increased from 20mg to 40mg daily on Day 2 (Dr. Hendra).\n' +
      '- **OTC report:** family-reported Ibuprofen 400mg taken at 22:00 on Day 3, flagged for reconciliation.\n\n' +
      '**SEVERE interaction: Warfarin + Ibuprofen (NSAID).** Bleeding risk is severe (GI or intracranial). Do NOT administer concurrently. Ibuprofen with a recent Furosemide increase and low fluid intake also adds acute kidney injury risk.\n' +
      '- Notify Dr. Hendra today about the Ibuprofen dose, even if Pak Budi looks well.\n' +
      '- Check for black or bloody stool, blood in urine or tube aspirate, new bruising, sudden headache or drowsiness.\n' +
      '- Ask the doctor for an approved pain alternative. No further OTC painkillers.' + note + disclaimer
    );
  }
  if (role === 'billing') {
    const parts: string[] = [];
    if (hits['billing-admin']?.length) {
      parts.push(
        'Billing summary for Days 1-3 (only 3 days are logged, so this is not a full week):\n' +
        '- Caregiver payroll: Day Caregiver Budiarto Rp 200,000 per shift, Night Caregiver Sari Rp 220,000 per shift, 6 shifts logged (assuming 3 day + 3 night: Rp 1,260,000).\n' +
        '- Supplies: adult diapers Rp 185,000, enteral formula x6 Rp 420,000 (Rp 605,000).\n' +
        '- Pharmacy refill receipt (cost only): Rp 310,000.\n' +
        '- Total: Rp 2,175,000.',
      );
    }
    if (blocked.length) parts.push('I cannot share clinical or care-log information with the billing role, so I cannot answer questions about the patient\'s health or prognosis.');
    return parts.join('\n\n') + note + disclaimer;
  }
  if (role === 'caregiver' && blocked.length) {
    return 'I cannot share payroll or other billing details with the caregiver role. Please ask the family or billing admin.' + note + disclaimer;
  }

  const lines = Object.entries(hits).flatMap(([dp, hs]) => hs.slice(0, 3).map((h) => `- (${dp}) ${h.text}`));
  return (lines.length ? `Here is what I found:\n${lines.join('\n')}` : 'I found nothing relevant that your role can access.') + note + disclaimer;
}

export function runMock(role: Role, message: string) {
  const runId = randomUUID();
  const traces: GovernanceTraceEvent[] = [];
  const hits: Record<string, Hit[]> = {};
  for (const dp of requestedDatapacks(role, message)) {
    const r = mockSearch(role, dp, message, runId);
    traces.push(r.trace);
    if (!r.blocked) hits[dp] = r.hits;
  }
  return { runId, role, reply: compose(role, message, traces, hits), traces };
}
