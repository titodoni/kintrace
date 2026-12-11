import cors from 'cors';
import express from 'express';
import { DATAPACKS, ROLES, ROLE_DATAPACK_ALLOWLIST, type HealthResponse, type RoleAccess } from '@kintrace/shared';

const app = express();
const port = Number(process.env.PORT ?? 3001);

app.use(cors());
app.use(express.json());

app.get('/api/health', (_req, res) => {
  const body: HealthResponse = {
    status: 'ok',
    app: 'KinTrace',
    mockMode: process.env.MOCK_MODE !== 'false',
    mekoConfigured: Boolean(process.env.MEKO_API_KEY),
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

app.listen(port, () => console.log(`KinTrace API listening on http://localhost:${port}`));
