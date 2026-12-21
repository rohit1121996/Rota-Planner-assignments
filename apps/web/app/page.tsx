'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createTRPCClient, httpBatchLink } from '@trpc/client';
import type { AppRouter } from '@rota/shared';

const api = createTRPCClient<AppRouter>({ links: [httpBatchLink({ url: '/api/trpc', fetch: (url, options) => fetch(url, { ...options, credentials: 'include' }) })] });
const currentMonth = new Date().toISOString().slice(0, 7);
type Rota = NonNullable<Awaited<ReturnType<typeof api.rota.get.query>>>;
type Person = Awaited<ReturnType<typeof api.members.list.query>>[number];
function time(iso: string, zone: string) { return new Intl.DateTimeFormat('en', { timeZone: zone, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso)); }
function ErrorNote({ message }: { message: string }) { return message ? <div className="notice error" role="alert">{message}</div> : null; }

export default function Home() {
  const [me, setMe] = useState<Person | null>(null);
  const [checking, setChecking] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [month, setMonth] = useState(currentMonth);
  const [zone, setZone] = useState('UTC');
  const [coverage, setCoverage] = useState({ startHour: 8, endHour: 20, shiftHours: 6 });
  const [roster, setRoster] = useState<Rota | null>(null);
  const [members, setMembers] = useState<Person[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [memberForm, setMemberForm] = useState({ name: '', email: '', password: '', timezone: 'Asia/Kolkata', country: 'IN', manualHolidays: '' });
  const viewerZone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone, []);

  const refresh = useCallback(async (m: string) => {
    const [people, rota] = await Promise.all([api.members.list.query(), api.rota.get.query({ month: m })]);
    setMembers(people); setRoster(rota);
  }, []);
  useEffect(() => { api.auth.me.query().then(u => { setMe(u); return refresh(month); }).catch(() => {}).finally(() => setChecking(false)); }, []);
  useEffect(() => { if (me) refresh(month).catch(e => setError(e.message)); }, [month]);

  async function signIn(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try {
      const r = await fetch('/api/auth/login', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
      if (!r.ok) throw new Error((await r.json()).error || 'Sign-in failed');
      setMe(await api.auth.me.query()); await refresh(month);
    } catch (e) { setError(e instanceof Error ? e.message : 'Sign-in failed'); }
    finally { setBusy(false); }
  }
  async function generateRota(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(''); setMessage('');
    try { const result = await api.rota.generate.mutate({ month, timezone: zone, ...coverage }); setRoster(result); setMessage(`Generated ${result.shifts.length} shifts. ${result.unfilled ? `${result.unfilled} need coverage.` : 'All covered.'}`); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not generate rota'); }
    finally { setBusy(false); }
  }
  async function addMember(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(''); setMessage('');
    try {
      await api.members.add.mutate({ ...memberForm, country: memberForm.country.toUpperCase(), manualHolidays: memberForm.manualHolidays.split(',').map(s => s.trim()).filter(Boolean) });
      setMemberForm({ name: '', email: '', password: '', timezone: 'Asia/Kolkata', country: 'IN', manualHolidays: '' });
      await refresh(month); setMessage('Engineer added. Share their credentials securely.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not add engineer'); }
    finally { setBusy(false); }
  }
  async function signOut() { await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' }); setMe(null); setRoster(null); setMembers([]); }
  if (checking) return <main className="center"><p className="muted">Opening Rota…</p></main>;
  if (!me) return <main className="login-wrap"><div className="login-brand"><div className="mark">R</div><h1>Rota</h1><p>On-call planning, with everyone’s local time in view.</p></div><form className="login-card" onSubmit={signIn}><h2>Sign in</h2><p className="muted">Lead workspace</p><label>Email<input type="email" value={email} onChange={e => setEmail(e.target.value)} required autoComplete="username" /></label><label>Password<input type="password" value={password} onChange={e => setPassword(e.target.value)} required autoComplete="current-password" /></label><ErrorNote message={error} /><button disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button></form></main>;
  const byId = new Map(members.map(m => [m.id, m]));
  return <div className="shell"><aside className="sidebar"><div className="brand"><div className="mark">R</div><span>Rota</span></div><nav><a className="active" href="#overview">Overview</a><a href="#coverage">Coverage</a><a href="#team">Team</a></nav><div className="sidebar-bottom"><span className="avatar">{me.name.slice(0, 1)}</span><span><b>{me.name}</b><small>Team lead</small></span><button className="text-button" onClick={signOut}>Sign out</button></div></aside><main className="main" id="overview"><header className="topline"><span>WORKSPACE / ON-CALL</span><span>Viewing in {viewerZone}</span></header><div className="title-row"><div><p className="eyebrow">TEAM OPERATIONS</p><h1>On-call overview</h1><p className="muted">Plan coverage across time zones and keep the workload visible.</p></div><label className="month-picker">Month<input type="month" value={month} onChange={e => setMonth(e.target.value)} /></label></div><ErrorNote message={error} />{message && <div className="notice success" role="status">{message}</div>}<div className="stats"><div className="stat"><span>Scheduled shifts</span><strong>{roster?.shifts.length ?? '—'}</strong><small>For {month}</small></div><div className="stat"><span>Open coverage</span><strong>{roster?.unfilled ?? '—'}</strong><small>Needs a decision</small></div><div className="stat"><span>Engineers</span><strong>{members.filter(m => m.role === 'engineer').length}</strong><small>Across {new Set(members.filter(m => m.role === 'engineer').map(m => m.country)).size} countries</small></div></div><div className="columns"><section className="panel" id="coverage"><div className="section-heading"><div><p className="eyebrow">01 / PLAN</p><h2>Coverage</h2></div></div><p className="muted">Daily hours in the coverage time zone. Shifts crossing midnight continue into the next day.</p><form className="coverage-form" onSubmit={generateRota}><label>Coverage time zone<input value={zone} onChange={e => setZone(e.target.value)} placeholder="Europe/London" required /></label><div className="form-row"><label>From hour<input type="number" min="0" max="23" value={coverage.startHour} onChange={e => setCoverage({ ...coverage, startHour: Number(e.target.value) })} /></label><label>To hour<input type="number" min="0" max="24" value={coverage.endHour} onChange={e => setCoverage({ ...coverage, endHour: Number(e.target.value) })} /></label><label>Shift hours<input type="number" min="1" max="12" value={coverage.shiftHours} onChange={e => setCoverage({ ...coverage, shiftHours: Number(e.target.value) })} /></label></div><button disabled={busy}>{busy ? 'Generating…' : roster ? 'Regenerate rota' : 'Generate rota'}</button></form></section><section className="panel" id="team"><div className="section-heading"><div><p className="eyebrow">02 / PEOPLE</p><h2>Team</h2></div><span className="count">{members.length}</span></div><div className="people-list">{members.filter(m => m.role === 'engineer').map(m => <div className="person" key={m.id}><span className="avatar">{m.name[0]}</span><div><b>{m.name}</b><small>{m.country} · {m.timezone}</small></div></div>)}</div><details><summary>Add engineer</summary><form className="member-form" onSubmit={addMember}><label>Name<input required value={memberForm.name} onChange={e => setMemberForm({ ...memberForm, name: e.target.value })} /></label><label>Email<input required type="email" value={memberForm.email} onChange={e => setMemberForm({ ...memberForm, email: e.target.value })} /></label><label>Temporary password<input required type="password" minLength={12} value={memberForm.password} onChange={e => setMemberForm({ ...memberForm, password: e.target.value })} /></label><div className="form-row"><label>Time zone<input required value={memberForm.timezone} onChange={e => setMemberForm({ ...memberForm, timezone: e.target.value })} /></label><label>Country<input required maxLength={2} value={memberForm.country} onChange={e => setMemberForm({ ...memberForm, country: e.target.value })} /></label></div><label>Manual holidays (YYYY-MM-DD, comma separated)<input value={memberForm.manualHolidays} onChange={e => setMemberForm({ ...memberForm, manualHolidays: e.target.value })} /></label><button disabled={busy}>Add engineer</button></form></details></section></div><section className="panel roster"><div className="section-heading"><div><p className="eyebrow">03 / SCHEDULE</p><h2>Monthly rota</h2></div><span className="muted">Your local time · {viewerZone}</span></div>{!roster ? <div className="empty"><h3>No rota for {month}</h3><p>Set the daily coverage above, then generate the first schedule.</p></div> : <div className="table-wrap"><table><thead><tr><th>Coverage start</th><th>Coverage end</th><th>Engineer</th><th>Engineer local time</th><th>Why assigned</th></tr></thead><tbody>{roster.shifts.map(s => { const member = s.memberId ? byId.get(s.memberId) : null; return <tr key={s.id} className={!member ? 'unfilled' : ''}><td>{time(s.startsAt, viewerZone)}</td><td>{time(s.endsAt, viewerZone)}</td><td><b>{member?.name || 'Unfilled'}</b></td><td>{member ? `${time(s.startsAt, member.timezone)} – ${time(s.endsAt, member.timezone)}` : '—'}</td><td className="reason">{s.reason}</td></tr>; })}</tbody></table></div>}</section>{roster && <section className="panel load-panel"><div className="section-heading"><div><p className="eyebrow">04 / FAIRNESS</p><h2>Team load</h2></div><span className="muted">Weighted = shifts + 0.5 × weekend + 0.5 × night</span></div><div className="table-wrap"><table><thead><tr><th>Engineer</th><th>Shifts</th><th>Weekends</th><th>Nights</th><th>Weighted load</th></tr></thead><tbody>{roster.loads.filter(l => byId.get(l.memberId)?.role === 'engineer').map(l => <tr key={l.memberId}><td><b>{l.name}</b></td><td>{l.shifts}</td><td>{l.weekendShifts}</td><td>{l.nightShifts}</td><td><strong>{l.weightedLoad.toFixed(1)}</strong></td></tr>)}</tbody></table></div></section>}</main></div>;
}
