import type { Datapack } from '@kintrace/shared';

export interface SeedMemory {
  key: string; // stable id used for idempotency
  datapack: Datapack;
  agent_id: string;
  promote: boolean;
  text: string;
  metadata: { day: number; timestamp: string; author: string; category: string; [k: string]: unknown };
}

const t = (day: number, hhmm: string) => `2026-12-0${day}T${hhmm}:00+07:00`;

export const AGENTS: Record<Datapack, string> = {
  'daily-care-logs': 'caregiver-agent',
  'pharmacy-meds': 'pharmacist-agent',
  'clinical-notes': 'clinical-agent',
  'billing-admin': 'billing-agent',
};

export const SEED_MEMORIES: SeedMemory[] = [
  // daily-care-logs
  {
    key: 'care-d1', datapack: 'daily-care-logs', agent_id: 'caregiver-agent', promote: false,
    text: 'Day 1 care log (baseline): Pak Budi tube feeding total 1,500 ml, 5 wet diapers. Warfarin 5mg given at 20:00 by Night Caregiver Sari.',
    metadata: { day: 1, timestamp: t(1, '21:00'), author: 'Night Caregiver Sari', category: 'care-log' },
  },
  {
    key: 'care-d2', datapack: 'daily-care-logs', agent_id: 'caregiver-agent', promote: false,
    text: 'Day 2 care log: Pak Budi tube feeding total 1,350 ml, 4 wet diapers. Mild ankle swelling noted. Warfarin 5mg given at 20:00.',
    metadata: { day: 2, timestamp: t(2, '21:00'), author: 'Night Caregiver Sari', category: 'care-log' },
  },
  {
    key: 'care-d3', datapack: 'daily-care-logs', agent_id: 'caregiver-agent', promote: false,
    text: 'Day 3 care log (critical): Pak Budi tube feeding dropped to 1,000 ml (refused afternoon feed), only 2 wet diapers, shoulder ache noted. Night Caregiver Sari gave Warfarin 5mg LATE at 23:30 and did not notify the morning shift verbally. A family member gave OTC Ibuprofen 400mg at 22:00 for shoulder pain.',
    metadata: { day: 3, timestamp: t(3, '23:45'), author: 'Night Caregiver Sari', category: 'care-log', severity: 'critical' },
  },
  // pharmacy-meds
  {
    key: 'pharm-allergy', datapack: 'pharmacy-meds', agent_id: 'pharmacist-agent', promote: true,
    text: 'Allergies for Pak Budi: Sulfa drugs.',
    metadata: { day: 1, timestamp: t(1, '09:00'), author: 'Pharmacist (synthetic)', category: 'allergy' },
  },
  {
    key: 'pharm-meds', datapack: 'pharmacy-meds', agent_id: 'pharmacist-agent', promote: true,
    text: 'Active reconciled medications for Pak Budi: Warfarin 5mg once daily at 20:00. Furosemide increased from 20mg to 40mg daily on Day 2 per Dr. Hendra.',
    metadata: { day: 2, timestamp: t(2, '10:30'), author: 'Pharmacist (synthetic)', category: 'medication-reconciliation' },
  },
  {
    key: 'pharm-d3-nsaid', datapack: 'pharmacy-meds', agent_id: 'pharmacist-agent', promote: false,
    text: 'Day 3 log: family-reported OTC Ibuprofen 400mg taken by Pak Budi at 22:00. Flagged for medication reconciliation.',
    metadata: { day: 3, timestamp: t(3, '22:30'), author: 'Pharmacist (synthetic)', category: 'otc-report', flagged: true },
  },
  // clinical-notes
  {
    key: 'clin-d1', datapack: 'clinical-notes', agent_id: 'clinical-agent', promote: false,
    text: 'Day 1 baseline post-stroke assessment by Dr. Hendra: stable kidney function (eGFR 62), mild ankle edema.',
    metadata: { day: 1, timestamp: t(1, '11:00'), author: 'Dr. Hendra', category: 'assessment' },
  },
  {
    key: 'clin-d2', datapack: 'clinical-notes', agent_id: 'clinical-agent', promote: false,
    text: 'Day 2 note by Dr. Hendra: increased Furosemide from 20mg to 40mg daily to reduce ankle swelling. Monitor hydration and urine output over the next 72 hours.',
    metadata: { day: 2, timestamp: t(2, '10:00'), author: 'Dr. Hendra', category: 'plan-change' },
  },
  {
    key: 'clin-sensitive', datapack: 'clinical-notes', agent_id: 'clinical-agent', promote: false,
    text: 'Sensitive clinical note: mild post-stroke depressive symptoms noted in Pak Budi. Keep prognosis discussion private between the doctor and the primary family caregiver.',
    metadata: { day: 2, timestamp: t(2, '11:30'), author: 'Dr. Hendra', category: 'sensitive', confidential: true },
  },
  // billing-admin
  {
    key: 'bill-payroll', datapack: 'billing-admin', agent_id: 'billing-agent', promote: false,
    text: 'Caregiver payroll Days 1-3: Day Caregiver Budiarto Rp 200,000 per shift, Night Caregiver Sari Rp 220,000 per shift. 6 shifts logged in total.',
    metadata: { day: 3, timestamp: t(3, '18:00'), author: 'Billing admin', category: 'payroll' },
  },
  {
    key: 'bill-supplies', datapack: 'billing-admin', agent_id: 'billing-agent', promote: false,
    text: 'Supply receipts: adult diapers pack Rp 185,000; enteral feeding formula x6 Rp 420,000.',
    metadata: { day: 2, timestamp: t(2, '15:00'), author: 'Billing admin', category: 'supplies' },
  },
  {
    key: 'bill-pharmacy', datapack: 'billing-admin', agent_id: 'billing-agent', promote: false,
    text: 'Day 2 pharmacy refill receipt: Rp 310,000 (itemized cost only).',
    metadata: { day: 2, timestamp: t(2, '16:00'), author: 'Billing admin', category: 'pharmacy-receipt' },
  },
];

export const KB_FILES: { file: string; datapack: Datapack }[] = [
  { file: 'data/kb/drug-interactions.md', datapack: 'pharmacy-meds' },
  { file: 'data/kb/dehydration-protocol.md', datapack: 'clinical-notes' },
  { file: 'data/kb/pak-budi-care-plan.md', datapack: 'daily-care-logs' },
];
