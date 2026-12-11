import type { HealthResponse, Role, RoleAccess } from '@kintrace/shared';

export const ROLE_LABEL: Record<Role, string> = { caregiver: 'Caregiver', pharmacist: 'Pharmacist', clinical: 'Clinical', billing: 'Billing' };
const ORDER: Role[] = ['caregiver', 'pharmacist', 'clinical', 'billing'];

export default function Header({ role, onRole, health, access }: { role: Role; onRole: (r: Role) => void; health: HealthResponse | null; access?: RoleAccess }) {
  return (
    <>
      <header className="grid grid-cols-[1fr_auto_1fr] items-center gap-4 border-b border-slate-200 bg-white px-6 py-3">
        <div className="min-w-0">
          <div className="flex items-baseline gap-3">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">Kin<span className="text-emerald-600">Trace</span></h1>
            <span className="text-sm text-slate-500">Governed Home-Care Context</span>
          </div>
          <span className="mt-1 inline-block rounded-full bg-slate-100 px-3 py-0.5 text-xs font-medium text-slate-700">
            Patient: Pak Budi (74, Post-Stroke) • Day 4 (Dec 4, 2026)
          </span>
        </div>

        <nav className="flex rounded-xl bg-slate-100 p-1" aria-label="Role switcher">
          {ORDER.map((r) => (
            <button
              key={r}
              onClick={() => onRole(r)}
              className={`rounded-lg px-5 py-2 text-sm font-semibold transition ${r === role ? 'bg-slate-900 text-white shadow' : 'text-slate-600 hover:bg-white'}`}
            >
              {ROLE_LABEL[r]}
            </button>
          ))}
        </nav>

        <div className="flex items-center justify-end gap-2">
          {health ? (
            <>
              <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800">● API Connected</span>
              <span className={`rounded-full px-3 py-1 text-xs font-bold ${health.mockMode ? 'bg-amber-100 text-amber-800' : 'bg-sky-100 text-sky-800'}`}>
                {health.mockMode ? 'MOCK MODE' : 'LIVE MEKO'}
              </span>
            </>
          ) : (
            <span className="rounded-full bg-rose-100 px-3 py-1 text-xs font-semibold text-rose-800">● API Offline</span>
          )}
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50 px-6 py-2 text-sm">
        <span className="font-semibold text-slate-700">{ROLE_LABEL[role]} access:</span>
        {access?.allowed.map((d) => (
          <span key={d} className="rounded-full bg-emerald-100 px-3 py-0.5 font-medium text-emerald-800">🔓 {d}</span>
        ))}
        {access?.blocked.map((d) => (
          <span key={d} className="rounded-full bg-rose-50 px-3 py-0.5 font-medium text-rose-400 line-through decoration-rose-300">🔒 {d}</span>
        ))}
      </div>
    </>
  );
}
