import { useState } from 'react';
import type { GovernanceTraceEvent } from '@kintrace/shared';

export default function TraceCard({ t }: { t: GovernanceTraceEvent }) {
  const [open, setOpen] = useState(false);
  const blocked = t.decision === 'BLOCKED';
  const time = new Date(t.timestamp).toLocaleTimeString([], { hour12: false });
  return (
    <article className={`rounded-xl border bg-white p-3 shadow-sm ${blocked ? 'border-rose-300' : 'border-emerald-200'}`}>
      <div className="flex items-center gap-2">
        <span className={`rounded-md px-2.5 py-0.5 text-xs font-bold tracking-wide text-white ${blocked ? 'bg-rose-600' : 'bg-emerald-600'}`}>{t.decision}</span>
        <span className="text-xs text-slate-500">{time}</span>
        {t.latencyMs !== undefined && <span className="text-xs text-slate-500">• {t.latencyMs} ms</span>}
        {t.mock && <span className="ml-auto rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">MOCK</span>}
      </div>
      <p className="mt-1.5 font-mono text-[13px] text-slate-800">
        <strong>{t.role}-agent</strong> → <strong>{t.requestedDatapack || '(none)'}</strong> via <span className="text-slate-600">{t.tool}</span>
      </p>
      {t.query && <p className="mt-0.5 truncate text-xs text-slate-500" title={t.query}>“{t.query}”</p>}

      {blocked && (
        <div className="mt-2 rounded-lg border border-rose-300 bg-rose-50 p-2 text-sm text-rose-900">
          <p className="font-bold">{t.reason}</p>
          <p className="text-xs">Enforced in TypeScript allowlist — Meko MCP was never called.</p>
        </div>
      )}

      {!blocked && t.error && <p className="mt-2 rounded-lg bg-amber-50 p-2 text-xs text-amber-900">Meko error: {t.error}</p>}

      {!blocked && (t.snippets?.length || t.mekoIds?.length) ? (
        <div className="mt-2">
          <button onClick={() => setOpen(!open)} className="text-xs font-semibold text-emerald-700 hover:underline">
            {open ? '▾' : '▸'} Meko IDs &amp; retrieved snippets ({t.snippets?.length ?? 0})
          </button>
          {open && (
            <div className="mt-1.5 space-y-1.5 rounded-lg bg-slate-50 p-2">
              {t.mekoIds && t.mekoIds.length > 0 && (
                <p className="break-all font-mono text-[11px] text-slate-600">IDs: {t.mekoIds.map((i) => i.slice(0, 13)).join(' · ')}</p>
              )}
              {t.snippets?.map((s, i) => <p key={i} className="border-l-2 border-emerald-300 pl-2 text-xs text-slate-700">{s}</p>)}
            </div>
          )}
        </div>
      ) : null}
    </article>
  );
}
