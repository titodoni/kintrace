import { useEffect, useState } from 'react';
import type { GovernanceTraceEvent, Role } from '@kintrace/shared';
import { getMekoLog, type MekoLogs } from '../api';
import TraceCard from './TraceCard';

type Filter = 'all' | 'role' | 'blocked';

export default function Inspector({ traces, role, onRefresh, onClear, refreshKey }: {
  traces: GovernanceTraceEvent[]; role: Role; onRefresh: () => void; onClear: () => void | Promise<void>; refreshKey: number;
}) {
  const [tab, setTab] = useState<'audit' | 'meko'>('audit');
  const [filter, setFilter] = useState<Filter>('all');
  const shown = traces.filter((t) => (filter === 'role' ? t.role === role : filter === 'blocked' ? t.decision === 'BLOCKED' : true));
  const blockedCount = traces.filter((t) => t.decision === 'BLOCKED').length;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b border-slate-200 px-4 py-2">
        <h2 className="mr-auto text-base font-bold text-slate-900">Governance &amp; Meko Trace Inspector</h2>
        <button onClick={onRefresh} className="rounded-md border border-slate-300 px-2.5 py-1 text-xs font-semibold hover:bg-slate-100">Refresh</button>
        <button onClick={onClear} className="rounded-md border border-slate-300 px-2.5 py-1 text-xs font-semibold hover:bg-slate-100">Clear</button>
      </div>
      <div className="flex gap-1 border-b border-slate-200 px-4 pt-2">
        {([['audit', `Live Audit Trail (${traces.length})`], ['meko', 'Meko Query Log']] as const).map(([k, label]) => (
          <button key={k} onClick={() => setTab(k)}
            className={`rounded-t-lg px-4 py-1.5 text-sm font-semibold ${tab === k ? 'border border-b-white border-slate-200 bg-white text-slate-900' : 'text-slate-500 hover:text-slate-800'}`}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'audit' ? (
        <>
          <div className="flex items-center gap-2 px-4 py-2 text-xs">
            {([['all', 'All Roles'], ['role', 'Current Role'], ['blocked', `Blocked Only (${blockedCount})`]] as const).map(([k, label]) => (
              <button key={k} onClick={() => setFilter(k)}
                className={`rounded-full px-3 py-1 font-semibold ${filter === k ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}>
                {label}
              </button>
            ))}
          </div>
          <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-4 pb-4">
            {shown.length === 0 && <p className="pt-8 text-center text-sm text-slate-400">No events yet. Ask the agent something to see governed Meko calls here.</p>}
            {shown.map((t) => <TraceCard key={t.id} t={t} />)}
          </div>
        </>
      ) : (
        <MekoLogView role={role} refreshKey={refreshKey} />
      )}
    </div>
  );
}

function MekoLogView({ role, refreshKey }: { role: Role; refreshKey: number }) {
  const [data, setData] = useState<MekoLogs | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    setData(null); setErr('');
    getMekoLog(role).then(setData).catch((e) => setErr(String(e)));
  }, [role, refreshKey]);

  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
      <p className="text-xs text-slate-500">Meko <code>selflearning_query_log</code>, limited to the datapacks the <strong>{role}</strong> role may read.</p>
      {err && <p className="text-sm text-rose-700">{err}</p>}
      {!data && !err && <p className="text-sm text-slate-400">Loading…</p>}
      {data?.logs.map((l) => (
        <section key={l.datapack} className="rounded-xl border border-slate-200 bg-white p-3">
          <h3 className="mb-2 font-mono text-sm font-bold text-emerald-700">{l.datapack}</h3>
          {l.rows ? (
            <table className="w-full text-left text-xs">
              <thead className="text-slate-500"><tr><th className="py-1">Query</th><th>Band</th><th>Reason</th></tr></thead>
              <tbody>
                {l.rows.map((r) => (
                  <tr key={r.log_id} className="border-t border-slate-100">
                    <td className="py-1.5 pr-2">{r.query}</td><td>{r.band}</td><td>{r.reason ?? '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <pre className="max-h-64 overflow-auto whitespace-pre-wrap text-[11px] text-slate-700">{l.raw}</pre>
          )}
        </section>
      ))}
    </div>
  );
}
