'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { createTRPCClient, httpBatchLink } from '@trpc/client';
import type { AppRouter } from '@rota/shared';

const api = createTRPCClient<AppRouter>({
  links: [
    httpBatchLink({
      url: '/api/trpc',
      fetch: (url, options) => fetch(url, { ...options, credentials: 'include' }),
    }),
  ],
});

const today = new Date();
const currentMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;

type Rota = NonNullable<Awaited<ReturnType<typeof api.rota.get.query>>>;
type Shift = Rota['shifts'][number];
type Person = Awaited<ReturnType<typeof api.members.list.query>>[number];
type Swap = Awaited<ReturnType<typeof api.swaps.list.query>>[number];
type SwapPreview = Awaited<ReturnType<typeof api.swaps.preview.query>>;
type FairnessSeries = Awaited<ReturnType<typeof api.analytics.fairnessSeries.query>>;
type HolidayCache = Awaited<ReturnType<typeof api.holidays.cacheStatus.query>>;

type WebRoute = 'dashboard' | 'team' | 'swaps' | 'analytics' | 'settings';
type TzMode = 'local' | 'coverage' | 'utc';

const REGION_MAP: Record<string, string> = {
  IN: 'India',
  AE: 'Gulf',
  SA: 'Gulf',
  QA: 'Gulf',
  FR: 'Europe',
  DE: 'Europe',
  GB: 'Europe',
  ES: 'Europe',
  IT: 'Europe',
  NL: 'Europe',
  US: 'US',
  CA: 'US',
};

const REGION_PRESETS = [
  { label: 'India (IST · IN)', timezone: 'Asia/Kolkata', country: 'IN' },
  { label: 'UAE / Gulf (GST · AE)', timezone: 'Asia/Dubai', country: 'AE' },
  { label: 'United Kingdom (GMT/BST · GB)', timezone: 'Europe/London', country: 'GB' },
  { label: 'France (CET/CEST · FR)', timezone: 'Europe/Paris', country: 'FR' },
  { label: 'Germany (CET/CEST · DE)', timezone: 'Europe/Berlin', country: 'DE' },
  { label: 'US East (EST/EDT · US)', timezone: 'America/New_York', country: 'US' },
  { label: 'US West (PST/PDT · US)', timezone: 'America/Los_Angeles', country: 'US' },
];

const COVERAGE_PRESETS = [
  { label: 'Daytime 08:00–20:00 (6h)', startHour: 8, endHour: 20, shiftHours: 6 },
  { label: '24/7 Follow-the-sun (8h)', startHour: 0, endHour: 24, shiftHours: 8 },
  { label: 'Overnight 20:00–08:00 (6h)', startHour: 20, endHour: 8, shiftHours: 6 },
];

function regionOf(country: string) {
  return REGION_MAP[country.toUpperCase()] || 'Global';
}

function holidaySourceOf(country: string) {
  return ['IN', 'AE'].includes(country.toUpperCase()) ? 'Fallback Config' : 'Nager.Date';
}

function formatDateTime(iso: string, zone: string) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(iso));
}

function formatTimeOnly(iso: string, zone: string) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(iso));
}

function formatMonthLabel(month: string) {
  return new Date(`${month}-01T12:00:00Z`).toLocaleDateString('en', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function stepMonth(month: string, delta: number) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + delta, 1)).toISOString().slice(0, 7);
}

function daysInMonth(month: string) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function dayOfMonthInZone(iso: string, month: string, zone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(iso));
  if (!parts.startsWith(month)) return null;
  return Number(parts.slice(8, 10));
}

function isWeekendDay(month: string, day: number) {
  const d = new Date(`${month}-${String(day).padStart(2, '0')}T12:00:00Z`);
  const wd = d.getUTCDay();
  return wd === 0 || wd === 6;
}

function isLocalNight(startsAt: string, endsAt: string, zone: string) {
  let t = new Date(startsAt).getTime();
  const end = new Date(endsAt).getTime();
  while (t < end) {
    const h = Number(
      new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', hour12: false }).format(new Date(t)),
    );
    if (h < 7 || h >= 22) return true;
    t += 3600_000;
  }
  return false;
}

function formatHour(h: number) {
  return `${String(h % 24).padStart(2, '0')}:00`;
}

function csvCell(value: string | number | null) {
  const raw = String(value ?? '');
  const safe = /^[\s]*[=+\-@]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export default function Home() {
  const [me, setMe] = useState<Person | null>(null);
  const [checking, setChecking] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [route, setRoute] = useState<WebRoute>('dashboard');
  const [tzMode, setTzMode] = useState<TzMode>('local');
  const [month, setMonth] = useState(currentMonth);
  const [zone, setZone] = useState('UTC');
  const [coverage, setCoverage] = useState({ startHour: 8, endHour: 20, shiftHours: 6 });

  const [roster, setRoster] = useState<Rota | null>(null);
  const [members, setMembers] = useState<Person[]>([]);
  const [swaps, setSwaps] = useState<Swap[]>([]);
  const [fairnessSeries, setFairnessSeries] = useState<FairnessSeries>([]);
  const [holidayCache, setHolidayCache] = useState<HolidayCache>([]);

  // Dashboard UI state
  const [selectedEngineerId, setSelectedEngineerId] = useState<string | null>(null);
  const [dashView, setDashView] = useState<'matrix' | 'table'>('matrix');
  const [whyShift, setWhyShift] = useState<{ shift: Shift; member: Person | null } | null>(null);
  const [showGenerateModal, setShowGenerateModal] = useState(false);
  const [showExportModal, setShowExportModal] = useState(false);

  // Team UI state
  const [teamRegionFilter, setTeamRegionFilter] = useState('ALL');
  const [teamSearch, setTeamSearch] = useState('');
  const [showAddMemberModal, setShowAddMemberModal] = useState(false);
  const [editingMemberId, setEditingMemberId] = useState<string | null>(null);
  const [memberForm, setMemberForm] = useState({
    name: '',
    email: '',
    password: '',
    timezone: 'Asia/Kolkata',
    country: 'IN',
    manualHolidays: '',
  });

  // Swaps UI state
  const [swapFilter, setSwapFilter] = useState<'ALL' | 'pending' | 'accepted' | 'declined'>('ALL');
  const [drawerSwap, setDrawerSwap] = useState<Swap | null>(null);
  const [swapShiftTarget, setSwapShiftTarget] = useState<Shift | null>(null);
  const [swapRecipientId, setSwapRecipientId] = useState('');
  const [swapPreview, setSwapPreview] = useState<SwapPreview | null>(null);
  const [swapPreviewError, setSwapPreviewError] = useState('');
  const [overrideSwap, setOverrideSwap] = useState<Swap | null>(null);
  const [overrideAccept, setOverrideAccept] = useState(true);
  const [overrideReason, setOverrideReason] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const viewerZone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', []);

  const refresh = useCallback(async (m: string) => {
    const [people, rota, swapList, series, cache] = await Promise.all([
      api.members.list.query(),
      api.rota.get.query({ month: m }),
      api.swaps.list.query(),
      api.analytics.fairnessSeries.query({ month: m }),
      api.holidays.cacheStatus.query(),
    ]);
    setMembers(people);
    setRoster(rota);
    setSwaps(swapList);
    setFairnessSeries(series);
    setHolidayCache(cache);
    if (rota?.coverage?.timezone) setZone(rota.coverage.timezone);
  }, []);

  useEffect(() => {
    api.auth.me
      .query()
      .then((u) => {
        setMe(u);
        return refresh(month);
      })
      .catch(() => {})
      .finally(() => setChecking(false));
  }, []);

  useEffect(() => {
    if (me) refresh(month).catch((e) => setError(e.message));
  }, [month, me, refresh]);

  useEffect(() => setSelectedEngineerId(null), [month]);

  async function signIn(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      if (!r.ok) throw new Error((await r.json()).error || 'Sign-in failed');
      const user = await api.auth.me.query();
      setMe(user);
      setRoute('dashboard');
      await refresh(month);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
    setMe(null);
    setRoster(null);
    setMembers([]);
    setSwaps([]);
    setFairnessSeries([]);
    setHolidayCache([]);
  }

  async function generateRota(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await api.rota.generate.mutate({ month, timezone: zone, ...coverage });
      setRoster(result);
      await refresh(month);
      setShowGenerateModal(false);
      setRoute('dashboard');
      setNotice(
        `Generated ${result.shifts.length} shifts for ${formatMonthLabel(month)}. ${
          result.unfilled ? `${result.unfilled} slot(s) need cover.` : '100% covered.'
        }`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not generate rota');
    } finally {
      setBusy(false);
    }
  }

  function openMemberForm(member?: Person) {
    setEditingMemberId(member?.id ?? null);
    setMemberForm({
      name: member?.name ?? '',
      email: member?.email ?? '',
      password: '',
      timezone: member?.timezone ?? 'Asia/Kolkata',
      country: member?.country ?? 'IN',
      manualHolidays: member?.manualHolidays.join(', ') ?? '',
    });
    setError('');
    setShowAddMemberModal(true);
  }

  async function saveMember(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const details = {
        name: memberForm.name,
        email: memberForm.email,
        country: memberForm.country.toUpperCase(),
        timezone: memberForm.timezone,
        manualHolidays: memberForm.manualHolidays
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      };
      if (editingMemberId) {
        await api.members.update.mutate({ id: editingMemberId, ...details });
      } else {
        await api.members.add.mutate({ ...details, password: memberForm.password });
      }
      setMemberForm({
        name: '',
        email: '',
        password: '',
        timezone: 'Asia/Kolkata',
        country: 'IN',
        manualHolidays: '',
      });
      setShowAddMemberModal(false);
      setEditingMemberId(null);
      await refresh(month);
      setNotice(
        editingMemberId
          ? 'Engineer updated. Regenerate affected months if their location or holidays changed.'
          : 'Team member added. Share their temporary credentials securely.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add engineer');
    } finally {
      setBusy(false);
    }
  }

  async function changeMemberStatus(member: Person) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api.members.setActive.mutate({ id: member.id, active: !member.active });
      await refresh(month);
      setSelectedEngineerId(null);
      setNotice(`${member.name} is now ${member.active ? 'inactive' : 'active'}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change engineer status');
    } finally {
      setBusy(false);
    }
  }

  async function refreshHolidays() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await api.holidays.refreshCache.mutate({ month });
      setHolidayCache(result);
      await refresh(month);
      setNotice(`Holiday calendars refreshed for ${formatMonthLabel(month)}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not refresh holiday calendars');
    } finally {
      setBusy(false);
    }
  }

  async function previewSwapForShift(shiftId: string, toMemberId: string) {
    setSwapRecipientId(toMemberId);
    setSwapPreview(null);
    setSwapPreviewError('');
    if (!toMemberId) return;
    setBusy(true);
    try {
      setSwapPreview(await api.swaps.preview.query({ shiftId, toMemberId }));
    } catch (err) {
      setSwapPreviewError(err instanceof Error ? err.message : 'Recipient unavailable for this shift');
    } finally {
      setBusy(false);
    }
  }

  async function submitSwapRequest() {
    if (!swapShiftTarget || !swapRecipientId) return;
    setBusy(true);
    setSwapPreviewError('');
    try {
      await api.swaps.request.mutate({ shiftId: swapShiftTarget.id, toMemberId: swapRecipientId });
      setSwapShiftTarget(null);
      setSwapRecipientId('');
      setSwapPreview(null);
      setWhyShift(null);
      await refresh(month);
      setNotice('Swap request sent. Shift updates once the target engineer accepts.');
    } catch (err) {
      setSwapPreviewError(err instanceof Error ? err.message : 'Could not send swap request');
    } finally {
      setBusy(false);
    }
  }

  async function respondSwap(id: string, accept: boolean) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api.swaps.respond.mutate({ id, accept });
      setDrawerSwap(null);
      await refresh(month);
      setNotice(accept ? 'Swap accepted and committed to rota.' : 'Swap request declined.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update swap');
    } finally {
      setBusy(false);
    }
  }

  function openLeadDecision(swap: Swap, accept: boolean) {
    setOverrideSwap(swap);
    setOverrideAccept(accept);
    setOverrideReason('');
    setError('');
  }

  async function submitLeadDecision(e: React.FormEvent) {
    e.preventDefault();
    if (!overrideSwap || !overrideReason.trim()) return;
    setBusy(true);
    setError('');
    try {
      await api.swaps.leadOverride.mutate({ id: overrideSwap.id, accept: overrideAccept, reason: overrideReason.trim() });
      setOverrideSwap(null);
      setDrawerSwap(null);
      await refresh(month);
      setNotice(overrideAccept ? 'Lead override accepted the handover and updated the rota.' : 'Lead override declined the request.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not resolve swap');
    } finally {
      setBusy(false);
    }
  }

  function exportRota(format: 'csv' | 'json') {
    if (!roster) return;
    const byId = new Map(members.map((m) => [m.id, m]));
    let content = '';
    let mime = 'text/plain';
    if (format === 'json') {
      content = JSON.stringify(roster, null, 2);
      mime = 'application/json';
    } else {
      const rows = ['startsAt,endsAt,engineer,timezone,reason'];
      for (const s of roster.shifts) {
        const m = s.memberId ? byId.get(s.memberId) : null;
        rows.push([s.startsAt, s.endsAt, m?.name || 'Unfilled', m?.timezone || '', s.reason].map(csvCell).join(','));
      }
      content = rows.join('\n');
      mime = 'text/csv';
    }
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `rota-${month}.${format}`;
    a.click();
    URL.revokeObjectURL(url);
    setShowExportModal(false);
    setNotice(`Downloaded rota-${month}.${format}`);
  }

  function exportSwapAudit() {
    const rows = [['id', 'requestedAt', 'resolvedAt', 'from', 'to', 'shiftStart', 'shiftEnd', 'status', 'decisionMode', 'decisionActor', 'decisionReason'].join(',')];
    for (const swap of swaps) {
      rows.push([
        swap.id, swap.createdAt, swap.resolvedAt, swap.fromName, swap.toName,
        swap.startsAt, swap.endsAt, swap.status, swap.resolutionMode,
        swap.resolutionActorName, swap.resolutionReason,
      ].map(csvCell).join(','));
    }
    const url = URL.createObjectURL(new Blob([rows.join('\n')], { type: 'text/csv' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `rota-swap-history-${month}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    setNotice('Swap history CSV downloaded.');
  }

  if (checking) {
    return (
      <main className="center">
        <p className="muted">Opening Rota…</p>
      </main>
    );
  }

  // Web / 01 Sign-In
  if (!me) {
    return (
      <main className="login-wrap">
        <div className="login-card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
            <span className="mark">R</span>
            <p className="login-eyebrow">Lead and Engineer Workspace · Web</p>
          </div>
          <h1>Sign in to Rota</h1>
          <p className="login-sub">
            Plan monthly cover or respond to a peer swap request.
          </p>
          <form onSubmit={signIn}>
            <label className="field">
              Email
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="lead@example.com"
                required
                autoComplete="username"
              />
            </label>
            <label className="field">
              Password
              <div className="password-wrap">
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  autoComplete="current-password"
                />
                <button
                  type="button"
                  className="password-toggle"
                  onClick={() => setShowPassword((v) => !v)}
                >
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>
            </label>
            {error && <div className="notice error">{error}</div>}
            <button className="btn btn-full" disabled={busy}>
              {busy ? 'Signing in…' : 'Sign In → Dashboard'}
            </button>
          </form>
          <div className="demo-box">
            <b>Seeded Workspace</b>
            Leads manage coverage and can record an override. Engineers can accept or decline requests addressed to them here or in the mobile app.
          </div>
        </div>
      </main>
    );
  }

  const isLead = me.role === 'lead';
  const engineers = members.filter((m) => m.role === 'engineer');
  const activeEngineers = engineers.filter((m) => m.active);
  const byId = new Map(members.map((m) => [m.id, m]));
  const displayZone =
    tzMode === 'utc'
      ? 'UTC'
      : tzMode === 'coverage' && roster?.coverage?.timezone
        ? roster.coverage.timezone
        : viewerZone;

  const pendingSwaps = swaps.filter((s) => s.status === 'pending');
  const swapsForMonth = swaps.filter((s) => s.month === month);
  const totalDays = daysInMonth(month);

  // KPI calculations from real roster data
  const engineerLoads =
    roster?.loads.filter((l) => byId.get(l.memberId)?.role === 'engineer' && byId.get(l.memberId)?.active) ?? [];
  const shiftCounts = engineerLoads.map((l) => l.shifts);
  const spread =
    shiftCounts.length > 0
      ? ((Math.max(...shiftCounts) - Math.min(...shiftCounts)) / 2).toFixed(1)
      : '—';
  const totalShifts = roster?.shifts.length ?? 0;
  const filledShifts = totalShifts - (roster?.unfilled ?? 0);
  const coveragePct = totalShifts > 0 ? `${Math.round((filledShifts / totalShifts) * 100)}%` : '—';
  const totalNights = engineerLoads.reduce((acc, l) => acc + l.nightShifts, 0);
  const unsocialPct = totalShifts > 0 ? `${((totalNights / totalShifts) * 100).toFixed(1)}%` : '—';
  const maxLoad = Math.max(...engineerLoads.map((l) => l.weightedLoad), 1);

  const visibleEngineers = engineers.filter(
    (eng) => (eng.active || !!roster?.shifts.some((shift) => shift.memberId === eng.id)) && (!selectedEngineerId || eng.id === selectedEngineerId),
  );
  const regionsOrder = ['India', 'Gulf', 'Europe', 'US', 'Global'];
  const unfilledShifts = (roster?.shifts ?? []).filter((s) => !s.memberId);

  const navItems: { id: WebRoute; label: string; badge?: number }[] = [
    { id: 'dashboard', label: 'Dashboard' },
    ...(isLead ? [{ id: 'team' as WebRoute, label: 'Team & Coverage' }] : []),
    { id: 'swaps', label: 'Swaps & Audit', badge: pendingSwaps.length || undefined },
    { id: 'analytics', label: 'Analytics' },
    { id: 'settings', label: 'Settings' },
  ];

  // Filtered team members for Team & Coverage
  const filteredTeam = engineers.filter((m) => {
    const regOk = teamRegionFilter === 'ALL' || regionOf(m.country) === teamRegionFilter;
    const q = teamSearch.trim().toLowerCase();
    const searchOk =
      !q ||
      m.name.toLowerCase().includes(q) ||
      m.country.toLowerCase().includes(q) ||
      m.timezone.toLowerCase().includes(q);
    return regOk && searchOk;
  });

  // Filtered swaps
  const filteredSwaps = swaps.filter((s) => swapFilter === 'ALL' || s.status === swapFilter);

  return (
    <div className="shell-root">
      {/* Top Prototype Workspace Bar */}
      <header className="topbar">
        <div className="topbar-left">
          <span className="mark">R</span>
          <div>
            <div className="topbar-title">Rota</div>
            <div className="topbar-sub">On-Call Operations · {isLead ? 'Lead Portal' : 'Engineer View'}</div>
          </div>
        </div>
        <div className="topbar-right">
          <label className="tz-pill">
            <span>TZ</span>
            <select value={tzMode} onChange={(e) => setTzMode(e.target.value as TzMode)}>
              <option value="local">Local ({viewerZone})</option>
              {roster?.coverage?.timezone && (
                <option value="coverage">Coverage ({roster.coverage.timezone})</option>
              )}
              <option value="utc">UTC</option>
            </select>
          </label>
          <div className="month-stepper">
            <button type="button" className="btn-icon" onClick={() => setMonth((m) => stepMonth(m, -1))}>
              ‹
            </button>
            <span className="tabular">{formatMonthLabel(month)}</span>
            <button type="button" className="btn-icon" onClick={() => setMonth((m) => stepMonth(m, 1))}>
              ›
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Web Nav */}
      <div className="mobile-nav">
        {navItems.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`nav-item ${route === item.id ? 'active' : ''}`}
            onClick={() => setRoute(item.id)}
          >
            {item.label} {item.badge ? `(${item.badge})` : ''}
          </button>
        ))}
        <button type="button" className="nav-item" onClick={signOut}>
          Sign out
        </button>
      </div>

      <div className="shell-body">
        {/* Sidebar */}
        <aside className="sidebar">
          <div>
            <div className="sidebar-section-label">{isLead ? 'Lead Workspace' : 'Engineer Workspace'}</div>
            <nav>
              {navItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`nav-item ${route === item.id ? 'active' : ''}`}
                  onClick={() => setRoute(item.id)}
                >
                  <span>{item.label}</span>
                  {item.badge ? <span className="nav-badge tabular">{item.badge}</span> : null}
                </button>
              ))}
            </nav>
          </div>

          <div className="sidebar-footer">
            <b>{me.name}</b>
            <small>
              {isLead ? 'Engineering Lead' : 'On-Call Engineer'} · {me.timezone}
            </small>
            <button type="button" className="signout-link" onClick={signOut}>
              Sign out
            </button>
          </div>
        </aside>

        {/* Main Content */}
        <main className="main-content">
          {error && <div className="notice error">{error}</div>}
          {notice && <div className="notice success">{notice}</div>}

          {/* WEB / 02 DASHBOARD */}
          {route === 'dashboard' && (
            <>
              <div className="page-header">
                <div>
                  <h1>Rota Dashboard — {formatMonthLabel(month)}</h1>
                  <p>
                    {roster
                      ? `Coverage ${roster.coverage.timezone} (${formatHour(roster.coverage.startHour)}–${formatHour(roster.coverage.endHour)}, ${roster.coverage.shiftHours}h shifts) · Viewing in ${displayZone}`
                      : `No rota generated for ${formatMonthLabel(month)} yet.`}
                  </p>
                </div>
                <div className="header-actions">
                  {roster && (
                    <div className="filter-pills">
                      <button
                        type="button"
                        className={`filter-pill ${dashView === 'matrix' ? 'active' : ''}`}
                        onClick={() => setDashView('matrix')}
                      >
                        Matrix
                      </button>
                      <button
                        type="button"
                        className={`filter-pill ${dashView === 'table' ? 'active' : ''}`}
                        onClick={() => setDashView('table')}
                      >
                        List
                      </button>
                    </div>
                  )}
                  {isLead && (
                    <button type="button" className="btn btn-secondary" onClick={() => setRoute('team')}>
                      Coverage Rules
                    </button>
                  )}
                  {roster && (
                    <button type="button" className="btn btn-secondary" onClick={() => setShowExportModal(true)}>
                      Export
                    </button>
                  )}
                  {isLead && (
                    <button type="button" className="btn" disabled={swapsForMonth.length > 0} onClick={() => setShowGenerateModal(true)} title={swapsForMonth.length > 0 ? 'This month has swap history that must be preserved' : undefined}>
                      {roster ? 'Regenerate Rota' : 'Generate Rota'}
                    </button>
                  )}
                </div>
              </div>

              {/* KPI Strip */}
              <div className="kpi-grid">
                <div className={`kpi-card ${roster && roster.unfilled > 0 ? 'kpi-warn' : ''}`}>
                  <div className="kpi-label">Coverage</div>
                  <div className="kpi-value tabular">{coveragePct}</div>
                  <div className="kpi-sub">
                    {roster ? `${roster.unfilled} gaps across ${totalDays} days` : 'Awaiting generation'}
                  </div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">Fairness Spread</div>
                  <div className="kpi-value tabular">{spread === '—' ? '—' : `±${spread} shifts`}</div>
                  <div className="kpi-sub">Min–max delta across {activeEngineers.length} active engineers</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">Scheduled Shifts</div>
                  <div className="kpi-value tabular">{roster ? totalShifts : '—'}</div>
                  <div className="kpi-sub">Nager.Date + regional fallback</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">Unsocial Hours</div>
                  <div className="kpi-value tabular">{unsocialPct}</div>
                  <div className="kpi-sub">22:00–07:00 local minimized</div>
                </div>
              </div>

              {!roster ? (
                <div className="empty">
                  <h3>No rota generated for {formatMonthLabel(month)}</h3>
                  <p>
                    {isLead
                      ? 'Click Generate Rota to build a fair, holiday-aware schedule for your global team.'
                      : 'Your team lead has not published this month’s rota yet.'}
                  </p>
                  {isLead && (
                    <button
                      type="button"
                      className="btn"
                      style={{ marginTop: 12 }}
                      onClick={() => setShowGenerateModal(true)}
                    >
                      Generate Rota
                    </button>
                  )}
                </div>
              ) : (
                <div className="dash-grid">
                  {/* Left: Matrix or List */}
                  <div className="card">
                    <div className="card-header">
                      <span className="card-title">
                        {dashView === 'matrix'
                          ? 'Monthly Shift Matrix · engineer local dates (click a shift for its reason)'
                          : 'Monthly Shift List'}
                      </span>
                      <div className="legend">
                        <span className="legend-item"><span className="swatch swatch-p" /> P Primary</span>
                        <span className="legend-item"><span className="swatch swatch-n" /> N Night</span>
                        <span className="legend-item"><span className="swatch swatch-hol" /> HOL</span>
                        <span className="legend-item"><span className="swatch swatch-open" /> ! Unfilled</span>
                      </div>
                    </div>

                    {dashView === 'matrix' ? (
                      <div className="matrix-wrap">
                        <table className="matrix-table tabular">
                          <thead>
                            <tr>
                              <th className="matrix-sticky">Engineer / TZ</th>
                              {Array.from({ length: totalDays }, (_, i) => {
                                const d = i + 1;
                                return (
                                  <th key={d} className={isWeekendDay(month, d) ? 'wknd' : ''}>
                                    {d}
                                  </th>
                                );
                              })}
                            </tr>
                          </thead>
                          <tbody>
                            {unfilledShifts.length > 0 && !selectedEngineerId && (
                              <>
                                <tr className="region-divider">
                                  <td colSpan={totalDays + 1}>Open Coverage Gaps</td>
                                </tr>
                                <tr>
                                  <td className="matrix-sticky">
                                    <b>Unfilled Slots</b>
                                    <div style={{ fontSize: 10, color: '#b91c1c' }}>
                                      {unfilledShifts.length} slot(s) need cover
                                    </div>
                                  </td>
                                  {Array.from({ length: totalDays }, (_, i) => {
                                    const d = i + 1;
                                    const gap = unfilledShifts.find(
                                      (s) => dayOfMonthInZone(s.startsAt, month, roster.coverage.timezone) === d,
                                    );
                                    return (
                                      <td key={d} style={{ padding: 2, textAlign: 'center' }}>
                                        {gap ? (
                                          <button
                                            type="button"
                                            className="matrix-cell-btn cell-open"
                                            onClick={() => setWhyShift({ shift: gap, member: null })}
                                          >
                                            !
                                          </button>
                                        ) : (
                                          <span style={{ color: '#e4e4e7' }}>·</span>
                                        )}
                                      </td>
                                    );
                                  })}
                                </tr>
                              </>
                            )}

                            {regionsOrder.map((reg) => {
                              const group = visibleEngineers.filter((eng) => regionOf(eng.country) === reg);
                              if (!group.length) return null;
                              return [
                                <tr key={`reg-${reg}`} className="region-divider">
                                  <td colSpan={totalDays + 1}>{reg}</td>
                                </tr>,
                                ...group.map((member) => (
                                  <tr key={member.id}>
                                    <td className="matrix-sticky">
                                      <div style={{ fontWeight: 500 }}>
                                        {member.name} {member.id === me.id ? '(You)' : ''}
                                      </div>
                                      <div style={{ fontSize: 10, color: '#71717a' }}>
                                        {member.country} · {member.timezone}
                                      </div>
                                    </td>
                                    {Array.from({ length: totalDays }, (_, i) => {
                                      const day = i + 1;
                                      const isoDay = `${month}-${String(day).padStart(2, '0')}`;
                                      const shift = roster.shifts.find(
                                        (s) =>
                                          s.memberId === member.id &&
                                          dayOfMonthInZone(s.startsAt, month, member.timezone) === day,
                                      );
                                      const isHoliday = roster.holidays[member.id]?.includes(isoDay);
                                      let code = '·';
                                      let cls = 'cell-off';
                                      if (shift) {
                                        const night = isLocalNight(shift.startsAt, shift.endsAt, member.timezone);
                                        code = night ? 'N' : 'P';
                                        cls = night ? 'cell-n' : 'cell-p';
                                      } else if (isHoliday) {
                                        code = 'HOL';
                                        cls = 'cell-hol';
                                      }

                                      return (
                                        <td key={day} style={{ padding: 2, textAlign: 'center' }}>
                                          {shift ? (
                                            <button
                                              type="button"
                                              className={`matrix-cell-btn ${cls}`}
                                              title={`${member.name} · Day ${day} · ${code}`}
                                              onClick={() => setWhyShift({ shift, member })}
                                            >
                                              {code}
                                            </button>
                                          ) : (
                                            <span className={`matrix-cell-btn ${cls}`}>{code}</span>
                                          )}
                                        </td>
                                      );
                                    })}
                                  </tr>
                                )),
                              ];
                            })}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div className="matrix-wrap">
                        <table className="data-table tabular">
                          <thead>
                            <tr>
                              <th>Start ({displayZone})</th>
                              <th>End ({displayZone})</th>
                              <th>Engineer</th>
                              <th>Engineer Local</th>
                              <th>Why Assigned</th>
                            </tr>
                          </thead>
                          <tbody>
                            {roster.shifts
                              .filter((s) => !selectedEngineerId || s.memberId === selectedEngineerId)
                              .map((s) => {
                                const member = s.memberId ? byId.get(s.memberId) ?? null : null;
                                return (
                                  <tr
                                    key={s.id}
                                    style={{ cursor: 'pointer' }}
                                    onClick={() => setWhyShift({ shift: s, member })}
                                  >
                                    <td>{formatDateTime(s.startsAt, displayZone)}</td>
                                    <td>{formatDateTime(s.endsAt, displayZone)}</td>
                                    <td>
                                      <b>{member?.name || 'Unfilled'}</b>
                                    </td>
                                    <td className="muted">
                                      {member
                                        ? `${formatDateTime(s.startsAt, member.timezone)} (${member.timezone})`
                                        : '—'}
                                    </td>
                                    <td className="muted">{s.reason}</td>
                                  </tr>
                                );
                              })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  {/* Right Rail: Team Load */}
                  <div className="card card-pad">
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        marginBottom: 10,
                      }}
                    >
                      <span className="card-title">Team Load</span>
                      {selectedEngineerId ? (
                        <button
                          type="button"
                          className="signout-link"
                          style={{ margin: 0 }}
                          onClick={() => setSelectedEngineerId(null)}
                        >
                          Clear filter
                        </button>
                      ) : (
                        <span style={{ fontSize: 11, color: '#71717a' }}>Click to filter</span>
                      )}
                    </div>

                    <div className="load-list">
                      {engineerLoads.map((l) => {
                        const eng = byId.get(l.memberId);
                        const pct = Math.round((l.weightedLoad / maxLoad) * 100);
                        const active = selectedEngineerId === l.memberId;
                        return (
                          <button
                            key={l.memberId}
                            type="button"
                            className={`load-item ${active ? 'active' : ''}`}
                            onClick={() =>
                              setSelectedEngineerId(active ? null : l.memberId)
                            }
                          >
                            <div className="load-top">
                              <span>{l.name}</span>
                              <span className="tabular muted">{l.shifts} shifts</span>
                            </div>
                            <div className="load-track">
                              <div className="load-fill" style={{ width: `${pct}%` }} />
                            </div>
                            <div className="load-meta tabular">
                              <span>
                                {eng ? `${regionOf(eng.country)} (${holidaySourceOf(eng.country)})` : '—'}
                              </span>
                              <span>
                                {l.weekendShifts} wknd · {l.nightShifts} night · {l.weightedLoad.toFixed(1)}
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </>
          )}

          {/* WEB / 03 TEAM & COVERAGE */}
          {route === 'team' && isLead && (
            <>
              <div className="page-header">
                <div>
                  <h1>Team &amp; Coverage Rules</h1>
                  <p>
                    Manage engineers, IANA timezones, Nager.Date vs. fallback holidays, and daily coverage windows.
                  </p>
                </div>
                <button type="button" className="btn" onClick={() => openMemberForm()}>
                  + Add Member
                </button>
              </div>

              <div className="team-grid">
                <div className="card">
                  <div className="card-header">
                    <div className="filter-pills">
                      {['ALL', 'India', 'Gulf', 'Europe', 'US'].map((r) => (
                        <button
                          key={r}
                          type="button"
                          className={`filter-pill ${teamRegionFilter === r ? 'active' : ''}`}
                          onClick={() => setTeamRegionFilter(r)}
                        >
                          {r}
                        </button>
                      ))}
                    </div>
                    <input
                      className="input-sm"
                      placeholder="Search engineer, TZ…"
                      value={teamSearch}
                      onChange={(e) => setTeamSearch(e.target.value)}
                    />
                  </div>
                  <div className="matrix-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Engineer</th>
                          <th>Timezone</th>
                          <th>Holiday Source</th>
                          <th>Manual Holidays</th>
                          <th>Status</th>
                          <th>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredTeam.map((m) => {
                          const src = holidaySourceOf(m.country);
                          return (
                            <tr key={m.id}>
                              <td>
                                <b>{m.name}</b>
                                <div className="muted" style={{ fontSize: 11 }}>{m.email}</div>
                              </td>
                              <td className="tabular">
                                <div>{m.timezone}</div>
                                <div className="muted" style={{ fontSize: 11 }}>
                                  {m.country} · {regionOf(m.country)}
                                </div>
                              </td>
                              <td>
                                <span
                                  className={`pill ${
                                    src === 'Nager.Date' ? 'pill-emerald' : 'pill-amber'
                                  }`}
                                >
                                  {src}
                                </span>
                              </td>
                              <td className="tabular muted">
                                {m.manualHolidays.length > 0 ? m.manualHolidays.join(', ') : 'None'}
                              </td>
                              <td><span className={`pill ${m.active ? 'pill-emerald' : 'pill-amber'}`}>{m.active ? 'Active' : 'Inactive'}</span></td>
                              <td>
                                <div className="header-actions">
                                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => openMemberForm(m)}>Edit</button>
                                  <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => changeMemberStatus(m)}>{m.active ? 'Disable' : 'Enable'}</button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                        {filteredTeam.length === 0 && (
                          <tr><td colSpan={6} className="muted">No engineers match this filter.</td></tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                <form className="card card-pad" onSubmit={generateRota}>
                  <h2 style={{ margin: '0 0 10px', fontSize: 14, fontWeight: 600 }}>
                    Coverage Slot Rules
                  </h2>
                  <div className="filter-pills" style={{ marginBottom: 12 }}>
                    {COVERAGE_PRESETS.map((p) => (
                      <button
                        key={p.label}
                        type="button"
                        className={`filter-pill ${
                          coverage.startHour === p.startHour &&
                          coverage.endHour === p.endHour &&
                          coverage.shiftHours === p.shiftHours
                            ? 'active'
                            : ''
                        }`}
                        onClick={() =>
                          setCoverage({
                            startHour: p.startHour,
                            endHour: p.endHour,
                            shiftHours: p.shiftHours,
                          })
                        }
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                  <label className="field">
                    Coverage Timezone (IANA)
                    <input
                      list="tz-list"
                      value={zone}
                      onChange={(e) => setZone(e.target.value)}
                      required
                    />
                    <datalist id="tz-list">
                      <option value="UTC" />
                      {REGION_PRESETS.map((r) => (
                        <option key={r.timezone} value={r.timezone}>
                          {r.label}
                        </option>
                      ))}
                    </datalist>
                  </label>
                  <div className="form-row">
                    <label className="field">
                      Start Hour
                      <input
                        type="number"
                        min="0"
                        max="23"
                        value={coverage.startHour}
                        onChange={(e) =>
                          setCoverage({ ...coverage, startHour: Number(e.target.value) })
                        }
                      />
                    </label>
                    <label className="field">
                      End Hour
                      <input
                        type="number"
                        min="0"
                        max="24"
                        value={coverage.endHour}
                        onChange={(e) =>
                          setCoverage({ ...coverage, endHour: Number(e.target.value) })
                        }
                      />
                    </label>
                  </div>
                  <label className="field">
                    Shift Length (hrs)
                    <input
                      type="number"
                      min="1"
                      max="12"
                      value={coverage.shiftHours}
                      onChange={(e) =>
                        setCoverage({ ...coverage, shiftHours: Number(e.target.value) })
                      }
                    />
                  </label>
                  <button
                    className="btn btn-full"
                    disabled={busy || swapsForMonth.length > 0}
                  >
                    {busy ? 'Generating…' : `Generate ${formatMonthLabel(month)}`}
                  </button>
                  {swapsForMonth.length > 0 && (
                    <p className="field-hint" style={{ color: '#92400e', marginTop: 8 }}>
                      This month has {swapsForMonth.length} swap record(s). Its rota cannot be regenerated without erasing the audit log.
                    </p>
                  )}
                </form>
              </div>
            </>
          )}

          {/* WEB / 04 SWAPS & AUDIT */}
          {route === 'swaps' && (
            <>
              <div className="page-header">
                <div>
                  <h1>Swaps &amp; Audit Log</h1>
                  <p>
                    The recipient can accept or decline. Leads can make a recorded override when necessary.
                  </p>
                </div>
                <button type="button" className="btn btn-secondary" disabled={swaps.length === 0} onClick={exportSwapAudit}>
                  Export CSV
                </button>
              </div>

              <div className="filter-pills" style={{ marginBottom: 14 }}>
                {(['ALL', 'pending', 'accepted', 'declined'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    className={`filter-pill ${swapFilter === f ? 'active' : ''}`}
                    onClick={() => setSwapFilter(f)}
                  >
                    {f === 'ALL' ? 'All' : f.charAt(0).toUpperCase() + f.slice(1)}
                  </button>
                ))}
              </div>

              {filteredSwaps.length === 0 ? (
                <div className="empty">
                  <h3>No swap requests</h3>
                  <p>
                    {isLead
                      ? 'Engineers can request shift handovers from mobile or the web dashboard.'
                      : 'Click any of your future shifts on the Dashboard matrix to request a handover.'}
                  </p>
                </div>
              ) : (
                <div className="swap-list">
                  {filteredSwaps.map((s) => (
                    <div key={s.id} className="swap-card">
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <b>
                            {s.fromName} → {s.toName}
                          </b>
                          <span
                            className={`pill ${
                              s.status === 'accepted'
                                ? 'pill-emerald'
                                : s.status === 'declined'
                                  ? 'pill-rose'
                                  : 'pill-amber'
                            }`}
                          >
                            {s.status}
                          </span>
                        </div>
                        <div className="muted tabular" style={{ marginTop: 4 }}>
                          {formatDateTime(s.startsAt, displayZone)} –{' '}
                          {formatTimeOnly(s.endsAt, displayZone)} ({displayZone})
                        </div>
                        {s.status === 'pending' && isLead && <div className="muted" style={{ marginTop: 4 }}>Awaiting {s.toName} · lead override available</div>}
                        {s.resolutionMode && <div className="muted" style={{ marginTop: 4 }}>Decided by {s.resolutionActorName || 'an earlier session'} ({s.resolutionMode === 'lead' ? 'lead override' : 'peer decision'})</div>}
                      </div>
                      <div className="header-actions">
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => setDrawerSwap(s)}
                        >
                          Details
                        </button>
                        {s.status === 'pending' && s.toUserId === me.id && (
                          <>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              disabled={busy}
                              onClick={() => respondSwap(s.id, false)}
                            >
                              Decline
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={busy}
                              onClick={() => respondSwap(s.id, true)}
                            >
                              Accept
                            </button>
                          </>
                        )}
                        {s.status === 'pending' && isLead && (
                          <>
                            <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => openLeadDecision(s, false)}>Lead Decline</button>
                            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => openLeadDecision(s, true)}>Lead Accept</button>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="card" style={{ marginTop: 16 }}>
                <div className="card-header">
                  <span className="card-title">Swap History Log</span>
                  <span className="muted">{swaps.length} records</span>
                </div>
                <div className="matrix-wrap">
                  <table className="data-table tabular">
                    <thead>
                      <tr>
                        <th>Requested</th>
                        <th>Resolved</th>
                        <th>From</th>
                        <th>To</th>
                        <th>Shift ({displayZone})</th>
                        <th>Status</th>
                        <th>Decision</th>
                      </tr>
                    </thead>
                    <tbody>
                      {swaps.map((s) => (
                        <tr key={s.id}>
                          <td className="muted">{formatDateTime(s.createdAt, displayZone)}</td>
                          <td className="muted">{s.resolvedAt ? formatDateTime(s.resolvedAt, displayZone) : 'Pending'}</td>
                          <td>{s.fromName}</td>
                          <td>{s.toName}</td>
                          <td>{formatDateTime(s.startsAt, displayZone)}</td>
                          <td>
                            <span
                              className={`pill ${
                                s.status === 'accepted'
                                  ? 'pill-emerald'
                                  : s.status === 'declined'
                                    ? 'pill-rose'
                                    : 'pill-amber'
                              }`}
                            >
                              {s.status}
                            </span>
                          </td>
                          <td>{s.resolutionMode ? `${s.resolutionActorName || 'Unknown'} · ${s.resolutionMode === 'lead' ? 'Lead override' : 'Peer'}` : s.status === 'pending' ? 'Awaiting decision' : 'Earlier record'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}

          {/* WEB / 05 ANALYTICS */}
          {route === 'analytics' && (
            <>
              <div className="page-header">
                <div>
                  <h1>Fairness &amp; Load Analytics</h1>
                  <p>
                    Real month-by-month load spread and unsocial hours. Select a month to inspect its rota.
                  </p>
                </div>
              </div>

              <div className="analytics-grid" style={{ marginBottom: 16 }}>
                {fairnessSeries.map((item) => (
                  <button
                    key={item.month}
                    type="button"
                    className={`card card-pad analytics-month ${item.month === month ? 'analytics-month-active' : ''}`}
                    onClick={() => { setMonth(item.month); setRoute('dashboard'); }}
                  >
                    <span className="card-title">{formatMonthLabel(item.month)}</span>
                    {item.generated ? (
                      <>
                        <strong className="analytics-value tabular">±{item.spread?.toFixed(1)} weighted shifts</strong>
                        <span className="muted tabular">{item.coveragePct?.toFixed(0)}% coverage · {item.nightPct?.toFixed(1)}% night shifts</span>
                      </>
                    ) : (
                      <span className="muted">No rota generated</span>
                    )}
                  </button>
                ))}
              </div>

              {!roster ? (
                <div className="empty">
                  <h3>No analytics for {formatMonthLabel(month)}</h3>
                  <p>Generate the monthly rota to inspect fairness metrics.</p>
                </div>
              ) : (
                <>
                  <h2 className="section-heading">Regional distribution · {formatMonthLabel(month)}</h2>
                  <div className="analytics-regions">
                  {['India', 'Gulf', 'Europe', 'US'].map((reg) => {
                    const regLoads = engineerLoads.filter((l) => {
                      const u = byId.get(l.memberId);
                      return u && regionOf(u.country) === reg;
                    });
                    const regShifts = regLoads.reduce((a, b) => a + b.shifts, 0);
                    const regWeekends = regLoads.reduce((a, b) => a + b.weekendShifts, 0);
                    const regNights = regLoads.reduce((a, b) => a + b.nightShifts, 0);
                    const pct = totalShifts > 0 ? Math.round((regShifts / totalShifts) * 100) : 0;
                    return (
                      <div key={reg} className="card card-pad">
                        <div style={{ fontWeight: 600, fontSize: 13 }}>{reg}</div>
                        <div style={{ fontSize: 24, fontWeight: 600, margin: '6px 0' }} className="tabular">
                          {regShifts} shifts
                        </div>
                        <div className="muted tabular" style={{ fontSize: 12 }}>
                          {regLoads.length} engineers · {regWeekends} weekends · {regNights} nights
                        </div>
                        <div className="load-track" style={{ marginTop: 10 }}>
                          <div className="load-fill" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                  </div>
                  <div className="card" style={{ marginTop: 16 }}>
                    <div className="card-header"><span className="card-title">Engineer load</span><span className="muted">Weighted load includes weekends and nights</span></div>
                    <div className="matrix-wrap">
                      <table className="data-table tabular">
                        <thead><tr><th>Engineer</th><th>Region</th><th>Shifts</th><th>Weekend</th><th>Night</th><th>Weighted Load</th></tr></thead>
                        <tbody>
                          {engineerLoads.map((item) => {
                            const person = byId.get(item.memberId);
                            return <tr key={item.memberId}>
                              <td><b>{item.name}</b></td>
                              <td>{person ? regionOf(person.country) : '—'}</td>
                              <td>{item.shifts}</td><td>{item.weekendShifts}</td><td>{item.nightShifts}</td><td><b>{item.weightedLoad.toFixed(1)}</b></td>
                            </tr>;
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              )}
            </>
          )}

          {/* WEB / 06 SETTINGS */}
          {route === 'settings' && (
            <div style={{ maxWidth: 820 }}>
              <div className="page-header">
                <div>
                  <h1>Settings &amp; Holiday Cache</h1>
                  <p>Inspect the external calendars used for eligibility and refresh the selected month.</p>
                </div>
              </div>
              <div className="card" style={{ marginBottom: 16 }}>
                <div className="card-header">
                  <div><div className="card-title">Holiday calendars</div><div className="muted" style={{ fontSize: 11, marginTop: 3 }}>Cached for seven days. Refreshing does not change an existing rota.</div></div>
                  {isLead && <button type="button" className="btn btn-sm" disabled={busy} onClick={refreshHolidays}>{busy ? 'Refreshing…' : `Refresh ${formatMonthLabel(month)}`}</button>}
                </div>
                {holidayCache.length === 0 ? (
                  <div className="empty"><h3>No cached calendars</h3><p>Generate a rota or refresh this month to fetch public holidays.</p></div>
                ) : (
                  <div className="matrix-wrap"><table className="data-table tabular">
                    <thead><tr><th>Country</th><th>Year</th><th>Last fetched</th><th>Status</th></tr></thead>
                    <tbody>{holidayCache.map((item) => {
                      const fresh = Date.now() - new Date(item.fetchedAt).getTime() < 7 * 86400_000;
                      return <tr key={`${item.country}-${item.year}`}>
                        <td><b>{item.country}</b></td><td>{item.year}</td><td>{formatDateTime(item.fetchedAt, displayZone)}</td>
                        <td><span className={`pill ${fresh ? 'pill-emerald' : 'pill-amber'}`}>{fresh ? 'Fresh' : 'Expired'}</span></td>
                      </tr>;
                    })}</tbody>
                  </table></div>
                )}
              </div>
              <div className="card card-pad" style={{ display: 'grid', gap: 12, fontSize: 12 }}>
                <div className="breakdown-row">
                  <span>Primary Holiday Source</span>
                  <b>Nager.Date v3 · server cache</b>
                </div>
                <div className="breakdown-row">
                  <span>Regional Fallback (IN / AE)</span>
                  <b>OpenWorkdays + Lead Manual Holidays</b>
                </div>
                <div className="breakdown-row">
                  <span>Auth &amp; Session Storage</span>
                  <b>Argon2id · HttpOnly SameSite Cookie / Expo SecureStore</b>
                </div>
                <div className="breakdown-row">
                  <span>Your Browser Timezone</span>
                  <b className="tabular">{viewerZone}</b>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* SLIDE-OVER DRAWER: WHY THIS SHIFT */}
      {whyShift && (
        <div className="overlay-backdrop drawer-right" onClick={() => setWhyShift(null)}>
          <div className="drawer-panel" onClick={(e) => e.stopPropagation()}>
            <div>
              <div className="drawer-head">
                <div>
                  <div className="drawer-eyebrow">Why This Shift</div>
                  <h3 className="drawer-title">
                    {whyShift.member ? whyShift.member.name : 'Unfilled Slot'}
                  </h3>
                  <p className="muted" style={{ fontSize: 12, margin: '4px 0 0' }}>
                    {whyShift.member
                      ? `${regionOf(whyShift.member.country)} (${whyShift.member.country}) · ${whyShift.member.timezone}`
                      : 'No eligible engineer available'}
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setWhyShift(null)}
                >
                  Close
                </button>
              </div>

              <div className="kv-grid tabular">
                <div className="kv-box">
                  <small>Display Time ({displayZone})</small>
                  <strong>
                    {formatDateTime(whyShift.shift.startsAt, displayZone)} –{' '}
                    {formatTimeOnly(whyShift.shift.endsAt, displayZone)}
                  </strong>
                </div>
                <div className="kv-box">
                  <small>Holiday Source</small>
                  <strong>
                    {whyShift.member ? holidaySourceOf(whyShift.member.country) : '—'}
                  </strong>
                </div>
              </div>

              {whyShift.member && (
                <div className="kv-box tabular" style={{ marginTop: 10 }}>
                  <small>Engineer Local Time ({whyShift.member.timezone})</small>
                  <strong>
                    {formatDateTime(whyShift.shift.startsAt, whyShift.member.timezone)} –{' '}
                    {formatTimeOnly(whyShift.shift.endsAt, whyShift.member.timezone)}
                  </strong>
                </div>
              )}

              <div style={{ marginTop: 16 }}>
                <div style={{ fontSize: 12, fontWeight: 600 }}>Solver Assignment Reason</div>
                <div className="breakdown-box">
                  <div>{whyShift.shift.reason}</div>
                  <div className="breakdown-row">
                    <span className="muted">Rest Rule</span>
                    <b>11h minimum between shifts</b>
                  </div>
                  <div className="breakdown-row">
                    <span className="muted">Local Holiday Guard</span>
                    <b>Checked before assignment</b>
                  </div>
                </div>
              </div>

              {!isLead &&
                whyShift.member?.id === me.id &&
                new Date(whyShift.shift.startsAt).getTime() > Date.now() && (
                  <div style={{ marginTop: 16 }}>
                    <button
                      type="button"
                      className="btn btn-full"
                      onClick={() => {
                        setSwapShiftTarget(whyShift.shift);
                        setSwapRecipientId('');
                        setSwapPreview(null);
                        setSwapPreviewError('');
                      }}
                    >
                      Request Swap (Preview Impact)
                    </button>
                  </div>
                )}
            </div>

            <div style={{ display: 'flex', gap: 8, paddingTop: 14, borderTop: '1px solid #e4e4e7' }}>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ flex: 1 }}
                onClick={() => {
                  setWhyShift(null);
                  setRoute('swaps');
                }}
              >
                Inspect Swaps
              </button>
              <button
                type="button"
                className="btn"
                style={{ flex: 1 }}
                onClick={() => setWhyShift(null)}
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SLIDE-OVER DRAWER: SWAP DETAILS */}
      {drawerSwap && (
        <div className="overlay-backdrop drawer-right" onClick={() => setDrawerSwap(null)}>
          <div className="drawer-panel" onClick={(e) => e.stopPropagation()}>
            <div>
              <div className="drawer-head">
                <div>
                  <div className="drawer-eyebrow">Swap Details</div>
                  <h3 className="drawer-title">
                    {drawerSwap.fromName} → {drawerSwap.toName}
                  </h3>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setDrawerSwap(null)}
                >
                  Close
                </button>
              </div>
              <div className="breakdown-box tabular" style={{ marginTop: 14 }}>
                <div className="breakdown-row">
                  <span className="muted">Shift Start</span>
                  <b>{formatDateTime(drawerSwap.startsAt, displayZone)}</b>
                </div>
                <div className="breakdown-row">
                  <span className="muted">Shift End</span>
                  <b>{formatDateTime(drawerSwap.endsAt, displayZone)}</b>
                </div>
                <div className="breakdown-row">
                  <span className="muted">Status</span>
                  <b>{drawerSwap.status}</b>
                </div>
                <div className="breakdown-row">
                  <span className="muted">Requested</span>
                  <b>{formatDateTime(drawerSwap.createdAt, displayZone)}</b>
                </div>
                {drawerSwap.resolvedAt && <div className="breakdown-row">
                  <span className="muted">Resolved</span>
                  <b>{formatDateTime(drawerSwap.resolvedAt, displayZone)}</b>
                </div>}
                {drawerSwap.resolutionMode && <div className="breakdown-row">
                  <span className="muted">Decision by</span>
                  <b>{drawerSwap.resolutionActorName || 'Unknown'} · {drawerSwap.resolutionMode === 'lead' ? 'Lead override' : 'Peer'}</b>
                </div>}
                {drawerSwap.resolutionReason && <div className="breakdown-row">
                  <span className="muted">Reason</span>
                  <b>{drawerSwap.resolutionReason}</b>
                </div>}
              </div>
              <p className="muted" style={{ fontSize: 12, marginTop: 12 }}>
                Acceptance by the recipient or a lead override rechecks holidays and rest before ownership changes.
              </p>
            </div>
            {drawerSwap.status === 'pending' && drawerSwap.toUserId === me.id && (
              <div style={{ display: 'flex', gap: 8, paddingTop: 14, borderTop: '1px solid #e4e4e7' }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ flex: 1 }}
                  disabled={busy}
                  onClick={() => respondSwap(drawerSwap.id, false)}
                >
                  Decline
                </button>
                <button
                  type="button"
                  className="btn"
                  style={{ flex: 1 }}
                  disabled={busy}
                  onClick={() => respondSwap(drawerSwap.id, true)}
                >
                  Accept Swap
                </button>
              </div>
            )}
            {drawerSwap.status === 'pending' && isLead && (
              <div style={{ display: 'flex', gap: 8, paddingTop: 14, borderTop: '1px solid #e4e4e7' }}>
                <button type="button" className="btn btn-secondary" style={{ flex: 1 }} onClick={() => openLeadDecision(drawerSwap, false)}>Lead Decline</button>
                <button type="button" className="btn" style={{ flex: 1 }} onClick={() => openLeadDecision(drawerSwap, true)}>Lead Accept</button>
              </div>
            )}
          </div>
        </div>
      )}

      {overrideSwap && (
        <div className="overlay-backdrop center-modal" onClick={() => setOverrideSwap(null)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="drawer-head" style={{ marginBottom: 14 }}>
              <h3 className="drawer-title">Lead {overrideAccept ? 'Accept' : 'Decline'} · {overrideSwap.fromName} → {overrideSwap.toName}</h3>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOverrideSwap(null)}>Close</button>
            </div>
            <p className="muted" style={{ fontSize: 12 }}>This decision is recorded as a lead override. Accepting also rechecks the recipient’s holiday and rest eligibility.</p>
            <form onSubmit={submitLeadDecision}>
              <label className="field">
                Reason for override
                <textarea value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} minLength={5} maxLength={500} required rows={3} placeholder="Explain why the lead is deciding on the recipient’s behalf" />
              </label>
              {error && <div className="notice error">{error}</div>}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
                <button type="button" className="btn btn-secondary" onClick={() => setOverrideSwap(null)}>Cancel</button>
                <button type="submit" className="btn" disabled={busy || overrideReason.trim().length < 5}>{busy ? 'Saving…' : `${overrideAccept ? 'Accept' : 'Decline'} and record`}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: GENERATE ROTA */}
      {showGenerateModal && (
        <div className="overlay-backdrop center-modal" onClick={() => setShowGenerateModal(false)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="drawer-head" style={{ marginBottom: 14 }}>
              <div>
                <h3 className="drawer-title">Generate Rota — {formatMonthLabel(month)}</h3>
                <p className="muted" style={{ fontSize: 11, margin: '2px 0 0' }}>
                  Executed on Bun + Hono + tRPC API
                </p>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setShowGenerateModal(false)}
              >
                ✕
              </button>
            </div>
            <form onSubmit={generateRota}>
              <label className="field">
                Coverage Timezone (IANA)
                <input value={zone} onChange={(e) => setZone(e.target.value)} required />
              </label>
              <div className="form-row">
                <label className="field">
                  From Hour
                  <input
                    type="number"
                    min="0"
                    max="23"
                    value={coverage.startHour}
                    onChange={(e) =>
                      setCoverage({ ...coverage, startHour: Number(e.target.value) })
                    }
                  />
                </label>
                <label className="field">
                  To Hour
                  <input
                    type="number"
                    min="0"
                    max="24"
                    value={coverage.endHour}
                    onChange={(e) =>
                      setCoverage({ ...coverage, endHour: Number(e.target.value) })
                    }
                  />
                </label>
                <label className="field">
                  Shift Hrs
                  <input
                    type="number"
                    min="1"
                    max="12"
                    value={coverage.shiftHours}
                    onChange={(e) =>
                      setCoverage({ ...coverage, shiftHours: Number(e.target.value) })
                    }
                  />
                </label>
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setShowGenerateModal(false)}
                >
                  Cancel
                </button>
                <button type="submit" className="btn" disabled={busy || swapsForMonth.length > 0}>
                  {busy ? 'Generating…' : 'Generate Rota'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: ADD OR EDIT MEMBER */}
      {showAddMemberModal && (
        <div className="overlay-backdrop center-modal" onClick={() => setShowAddMemberModal(false)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="drawer-head" style={{ marginBottom: 14 }}>
              <h3 className="drawer-title">{editingMemberId ? 'Edit Engineer' : 'Add Team Member'}</h3>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setShowAddMemberModal(false)}
              >
                ✕
              </button>
            </div>
            <form onSubmit={saveMember}>
              <label className="field">
                Region Preset
                <select
                  value=""
                  onChange={(e) => {
                    const p = REGION_PRESETS.find((r) => r.timezone === e.target.value);
                    if (p) setMemberForm({ ...memberForm, timezone: p.timezone, country: p.country });
                  }}
                >
                  <option value="">Select preset or enter manually…</option>
                  {REGION_PRESETS.map((r) => (
                    <option key={r.timezone} value={r.timezone}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                Full Name
                <input
                  required
                  value={memberForm.name}
                  onChange={(e) => setMemberForm({ ...memberForm, name: e.target.value })}
                />
              </label>
              <label className="field">
                Email
                <input
                  required
                  type="email"
                  value={memberForm.email}
                  onChange={(e) => setMemberForm({ ...memberForm, email: e.target.value })}
                />
              </label>
              {!editingMemberId && (
                <label className="field">
                  Temporary Password (min 12 chars)
                  <input
                    required
                    type="password"
                    minLength={12}
                    value={memberForm.password}
                    onChange={(e) => setMemberForm({ ...memberForm, password: e.target.value })}
                  />
                </label>
              )}
              <div className="form-row">
                <label className="field">
                  IANA Timezone
                  <input
                    required
                    value={memberForm.timezone}
                    onChange={(e) => setMemberForm({ ...memberForm, timezone: e.target.value })}
                  />
                </label>
                <label className="field">
                  Country (ISO-2)
                  <input
                    required
                    maxLength={2}
                    value={memberForm.country}
                    onChange={(e) => setMemberForm({ ...memberForm, country: e.target.value })}
                  />
                </label>
              </div>
              <label className="field">
                Manual Holidays (YYYY-MM-DD, comma-separated)
                <input
                  value={memberForm.manualHolidays}
                  onChange={(e) => setMemberForm({ ...memberForm, manualHolidays: e.target.value })}
                />
              </label>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setShowAddMemberModal(false)}
                >
                  Cancel
                </button>
                <button type="submit" className="btn" disabled={busy}>
                  {busy ? 'Saving…' : editingMemberId ? 'Save Changes' : 'Save Member'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: EXPORT */}
      {showExportModal && (
        <div className="overlay-backdrop center-modal" onClick={() => setShowExportModal(false)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="drawer-head" style={{ marginBottom: 14 }}>
              <h3 className="drawer-title">Export Rota — {formatMonthLabel(month)}</h3>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setShowExportModal(false)}
              >
                ✕
              </button>
            </div>
            <div style={{ display: 'grid', gap: 8 }}>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ justifyContent: 'space-between' }}
                onClick={() => exportRota('csv')}
              >
                <span>CSV Spreadsheet</span>
                <span className="muted">Download .csv</span>
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ justifyContent: 'space-between' }}
                onClick={() => exportRota('json')}
              >
                <span>JSON Payload</span>
                <span className="muted">Download .json</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: ENGINEER SWAP IMPACT PREVIEW */}
      {swapShiftTarget && (
        <div className="overlay-backdrop center-modal" onClick={() => setSwapShiftTarget(null)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="drawer-head" style={{ marginBottom: 12 }}>
              <div>
                <div className="drawer-eyebrow">Dry-Run Impact Gate · swaps.preview</div>
                <h3 className="drawer-title">Swap Impact Preview</h3>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setSwapShiftTarget(null)}
              >
                ✕
              </button>
            </div>
            <label className="field">
              Hand over shift to
              <select
                value={swapRecipientId}
                onChange={(e) => previewSwapForShift(swapShiftTarget.id, e.target.value)}
              >
                <option value="">Select teammate…</option>
                {engineers
                  .filter((eng) => eng.id !== me.id)
                  .map((eng) => (
                    <option key={eng.id} value={eng.id}>
                      {eng.name} ({eng.timezone})
                    </option>
                  ))}
              </select>
            </label>
            {swapPreviewError && <div className="notice error">{swapPreviewError}</div>}
            {swapPreview && (
              <div style={{ marginTop: 10 }}>
                <div className="notice success">
                  Open coverage: {swapPreview.coverage.before} → <b>{swapPreview.coverage.after}</b>
                </div>
                <table className="data-table tabular">
                  <thead>
                    <tr>
                      <th>Engineer</th>
                      <th>Before</th>
                      <th>After</th>
                    </tr>
                  </thead>
                  <tbody>
                    {swapPreview.after
                      .filter((l) => l.memberId === me.id || l.memberId === swapRecipientId)
                      .map((l) => {
                        const before = swapPreview.before.find((b) => b.memberId === l.memberId)!;
                        return (
                          <tr key={l.memberId}>
                            <td>{l.name}</td>
                            <td>{before.weightedLoad.toFixed(1)}</td>
                            <td>
                              <b>{l.weightedLoad.toFixed(1)}</b>
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setSwapShiftTarget(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn"
                disabled={busy || !swapPreview}
                onClick={submitSwapRequest}
              >
                {busy ? 'Sending…' : 'Send Swap Request'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
