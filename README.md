# KinTrace

*Governed home-care context for families, caregivers, pharmacists, and doctors, with a full Meko audit trail.*

> **Synthetic data only. Not for clinical use.** No real patient data is used anywhere in this project.

ContextCon Theme 6: Patient Context, Governed. Meko (over MCP) is the only storage, memory and audit layer. There is no traditional database.

## Setup

```bash
cp .env.example .env     # keep MOCK_MODE=true to avoid spending Meko quota
npm install
npm run typecheck
npm run dev              # API http://localhost:3001, web http://localhost:5173
npm run test:mcp         # Meko MCP handshake (needs MEKO_API_KEY)
```

## Governance

Access separation is enforced in backend code (`apps/api/src/governance.ts`) using the hard-coded `ROLE_DATAPACK_ALLOWLIST` in `packages/shared`, never by LLM prompts alone.

| Role | Datapacks |
|---|---|
| caregiver | daily-care-logs |
| pharmacist | pharmacy-meds |
| clinical | clinical-notes, daily-care-logs, pharmacy-meds |
| billing | billing-admin |
