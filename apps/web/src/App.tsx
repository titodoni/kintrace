import { useCallback, useEffect, useRef, useState } from 'react';
import type { GovernanceTraceEvent, HealthResponse, Role, RoleAccess } from '@kintrace/shared';
import { clearTraces, getHealth, getRoles, getTraces } from './api';
import Header from './components/Header';
import Inspector from './components/Inspector';
import Workspace, { type Msg } from './components/Workspace';

const EMPTY: Record<Role, Msg[]> = { caregiver: [], pharmacist: [], clinical: [], billing: [] };

export default function App() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [roles, setRoles] = useState<RoleAccess[]>([]);
  const [role, setRole] = useState<Role>('caregiver');
  const [threads, setThreads] = useState(EMPTY);
  const [traces, setTraces] = useState<GovernanceTraceEvent[]>([]);
  const [clearedAt, setClearedAt] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const clearedRef = useRef<string | null>(null);
  clearedRef.current = clearedAt;

  const refresh = useCallback(async () => {
    try {
      const all = await getTraces();
      // keep any events we already hold that the server list lacks (e.g. partial runs), newest first
      setTraces((prev) => {
        const byId = new Map<string, GovernanceTraceEvent>();
        for (const t of [...prev, ...all]) byId.set(t.id, t);
        return [...byId.values()].sort((a, b) => b.timestamp.localeCompare(a.timestamp)).slice(0, 100);
      });
    } catch { /* API offline: health pill shows it */ }
  }, []);

  useEffect(() => {
    getHealth().then(setHealth).catch(() => setHealth(null));
    getRoles().then(setRoles).catch(() => setRoles([]));
    void refresh();
    const t = setInterval(() => { void refresh(); getHealth().then(setHealth).catch(() => setHealth(null)); }, 1500);
    return () => clearInterval(t);
  }, [refresh]);

  const addTraces = useCallback((incoming: GovernanceTraceEvent[]) => {
    setTraces((prev) => {
      const byId = new Map<string, GovernanceTraceEvent>();
      for (const t of [...incoming, ...prev]) byId.set(t.id, t);
      return [...byId.values()].sort((a, b) => b.timestamp.localeCompare(a.timestamp)).slice(0, 100);
    });
    void refresh();
  }, [refresh]);

  const visible = clearedAt ? traces.filter((t) => t.timestamp > clearedAt) : traces;

  return (
    <div className="flex h-screen flex-col bg-slate-100 text-slate-900">
      <Header role={role} onRole={setRole} health={health} access={roles.find((r) => r.role === role)} />
      <main className="grid min-h-0 flex-1 grid-cols-[55fr_45fr] gap-3 p-3">
        <section className="min-h-0 overflow-hidden rounded-2xl border border-slate-200 bg-slate-50 shadow-sm">
          <Workspace role={role} threads={threads} setThreads={(fn) => setThreads(fn)} onTraces={addTraces} />
        </section>
        <section className="min-h-0 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <Inspector
            traces={visible} role={role} refreshKey={refreshKey}
            onRefresh={() => { setClearedAt(null); void refresh(); setRefreshKey((k) => k + 1); }}
            onClear={async () => { try { await clearTraces(); setTraces([]); setClearedAt(null); } catch { setClearedAt(new Date().toISOString()); } }}
          />
        </section>
      </main>
      <footer className="border-t border-slate-200 bg-white px-6 py-1.5 text-center text-xs text-slate-500">
        KinTrace • ContextCon Theme 6 • Synthetic data only — not for clinical use.
      </footer>
    </div>
  );
}
