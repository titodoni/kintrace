import { useEffect, useState } from 'react';
import type { HealthResponse, Role, RoleAccess } from '@kintrace/shared';

const LABELS: Record<Role, string> = {
  caregiver: 'Caregiver',
  pharmacist: 'Pharmacist',
  clinical: 'Clinical',
  billing: 'Billing',
};

export default function App() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [roles, setRoles] = useState<RoleAccess[]>([]);
  const [role, setRole] = useState<Role>('caregiver');

  useEffect(() => {
    fetch('/api/health').then((r) => r.json()).then(setHealth).catch(() => setHealth(null));
    fetch('/api/roles').then((r) => r.json()).then((d: { roles: RoleAccess[] }) => setRoles(d.roles)).catch(() => setRoles([]));
  }, []);

  const current = roles.find((r) => r.role === role);

  return (
    <div className="flex h-screen flex-col bg-slate-50 text-slate-900">
      <header className="flex items-center justify-between border-b bg-white px-4 py-3">
        <h1 className="text-lg font-bold">KinTrace</h1>
        <nav className="flex gap-2">
          {(Object.keys(LABELS) as Role[]).map((r) => (
            <button
              key={r}
              onClick={() => setRole(r)}
              className={`rounded px-3 py-1 text-sm ${r === role ? 'bg-teal-600 text-white' : 'bg-slate-200 hover:bg-slate-300'}`}
            >
              {LABELS[r]}
            </button>
          ))}
        </nav>
        {health ? (
          <span className="rounded-full bg-green-100 px-3 py-1 text-xs font-medium text-green-700">
            API Connected{health.mockMode ? ' (mock)' : ''}
          </span>
        ) : (
          <span className="rounded-full bg-red-100 px-3 py-1 text-xs font-medium text-red-700">API Offline</span>
        )}
      </header>

      <main className="grid flex-1 grid-cols-2 overflow-hidden">
        <section className="border-r p-4">
          <h2 className="mb-2 font-semibold">Chat</h2>
          <p className="text-sm text-slate-500">Chat placeholder for {LABELS[role]}.</p>
        </section>
        <section className="overflow-auto p-4">
          <h2 className="mb-2 font-semibold">Governance / Trace Inspector</h2>
          {current ? (
            <div className="space-y-3 text-sm">
              <div>
                <h3 className="font-medium text-green-700">Allowed datapacks</h3>
                <ul className="list-disc pl-5">{current.allowed.map((d) => <li key={d}>{d}</li>)}</ul>
              </div>
              <div>
                <h3 className="font-medium text-red-700">Blocked datapacks</h3>
                <ul className="list-disc pl-5">{current.blocked.map((d) => <li key={d}>{d}</li>)}</ul>
              </div>
            </div>
          ) : (
            <p className="text-sm text-slate-500">Loading roles…</p>
          )}
        </section>
      </main>

      <footer className="border-t bg-white px-4 py-2 text-center text-xs text-slate-400">
        Synthetic data only — not for clinical use
      </footer>
    </div>
  );
}
