'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { createTRPCClient, httpBatchLink } from '@trpc/client';
import type { AppRouter } from '@rota/shared';

const api = createTRPCClient<AppRouter>({
  links: [
    httpBatchLink({
      url: '/api/trpc',
      fetch: (url, options) =>
        fetch(url, { ...options, credentials: 'include' }),
    }),
  ],
});

const today = new Date();
const currentMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;

type Rota = NonNullable<Awaited<ReturnType<typeof api.rota.get.query>>>;
type Person = Awaited<ReturnType<typeof api.members.list.query>>[number];
type Swap = Awaited<ReturnType<typeof api.swaps.list.query>>[number];
type SwapPreview = Awaited<ReturnType<typeof api.swaps.preview.query>>;

type Tab = 'overview' | 'plan' | 'swaps';
type ShiftFilter = 'all' | 'mine' | 'unfilled' | 'weekend' | 'night';

const REGION_PRESETS = [
  { label: 'India (IST · IN)', timezone: 'Asia/Kolkata', country: 'IN' },
  { label: 'UAE / Gulf (GST · AE)', timezone: 'Asia/Dubai', country: 'AE' },
  {
    label: 'United Kingdom (GMT/BST · GB)',
    timezone: 'Europe/London',
    country: 'GB',
  },
  {
    label: 'Germany (CET/CEST · DE)',
    timezone: 'Europe/Berlin',
    country: 'DE',
  },
  {
    label: 'US East (EST/EDT · US)',
    timezone: 'America/New_York',
    country: 'US',
  },
  {
    label: 'US West (PST/PDT · US)',
    timezone: 'America/Los_Angeles',
    country: 'US',
  },
  { label: 'Singapore (SGT · SG)', timezone: 'Asia/Singapore', country: 'SG' },
];

const COVERAGE_PRESETS = [
  {
    label: 'Daytime 08:00–20:00 (6h)',
    startHour: 8,
    endHour: 20,
    shiftHours: 6,
  },
  {
    label: '24/7 Follow-the-sun (8h)',
    startHour: 0,
    endHour: 24,
    shiftHours: 8,
  },
  {
    label: 'Overnight 20:00–08:00 (6h)',
    startHour: 20,
    endHour: 8,
    shiftHours: 6,
  },
];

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

function formatClock(zone: string) {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date());
  } catch {
    return '—';
  }
}

function formatHour(h: number) {
  return `${String(h % 24).padStart(2, '0')}:00`;
}

function stepMonth(month: string, delta: number) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + delta, 1)).toISOString().slice(0, 7);
}

function isLocalWeekend(iso: string, zone: string) {
  const wd = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    weekday: 'short',
  }).format(new Date(iso));
  return wd === 'Sat' || wd === 'Sun';
}

function isLocalNight(startsAt: string, endsAt: string, zone: string) {
  let t = new Date(startsAt).getTime();
  const end = new Date(endsAt).getTime();
  while (t < end) {
    const h = Number(
      new Intl.DateTimeFormat('en-GB', {
        timeZone: zone,
        hour: '2-digit',
        hour12: false,
      }).format(new Date(t)),
    );
    if (h < 7 || h >= 22) return true;
    t += 3600_000;
  }
  return false;
}

function daysInMonth(month: string) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function ErrorNote({ message }: { message: string }) {
  return message ? (
    <div className="notice error" role="alert">
      {message}
    </div>
  ) : null;
}

export default function Home() {
  const [me, setMe] = useState<Person | null>(null);
  const [checking, setChecking] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [tab, setTab] = useState<Tab>('overview');
  const [month, setMonth] = useState(currentMonth);
  const [zone, setZone] = useState('UTC');
  const [coverage, setCoverage] = useState({
    startHour: 8,
    endHour: 20,
    shiftHours: 6,
  });
  const [timeView, setTimeView] = useState<'viewer' | 'coverage'>('viewer');

  const [roster, setRoster] = useState<Rota | null>(null);
  const [members, setMembers] = useState<Person[]>([]);
  const [swaps, setSwaps] = useState<Swap[]>([]);

  const [filter, setFilter] = useState<ShiftFilter>('all');
  const [engineerFilter, setEngineerFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [swapShiftId, setSwapShiftId] = useState<string | null>(null);
  const [swapRecipientId, setSwapRecipientId] = useState<string>('');
  const [swapPreview, setSwapPreview] = useState<SwapPreview | null>(null);
  const [swapError, setSwapError] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const [memberForm, setMemberForm] = useState({
    name: '',
    email: '',
    password: '',
    timezone: 'Asia/Kolkata',
    country: 'IN',
    manualHolidays: '',
  });

  const viewerZone = useMemo(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    [],
  );

  const refresh = useCallback(async (m: string) => {
    const [people, rota, swapList] = await Promise.all([
      api.members.list.query(),
      api.rota.get.query({ month: m }),
      api.swaps.list.query(),
    ]);
    setMembers(people);
    setRoster(rota);
    setSwaps(swapList);
    if (rota?.coverage?.timezone) {
      setZone(rota.coverage.timezone);
    }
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
      await refresh(month);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setBusy(false);
    }
  }

  async function generateRota(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const result = await api.rota.generate.mutate({
        month,
        timezone: zone,
        ...coverage,
      });
      setRoster(result);
      setMessage(
        `Generated ${result.shifts.length} shifts for ${month}. ${
          result.unfilled
            ? `${result.unfilled} slot(s) remain unfilled.`
            : 'All slots covered.'
        }`,
      );
      setTab('overview');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not generate rota');
    } finally {
      setBusy(false);
    }
  }

  async function addMember(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await api.members.add.mutate({
        ...memberForm,
        country: memberForm.country.toUpperCase(),
        manualHolidays: memberForm.manualHolidays
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      });
      setMemberForm({
        name: '',
        email: '',
        password: '',
        timezone: 'Asia/Kolkata',
        country: 'IN',
        manualHolidays: '',
      });
      await refresh(month);
      setMessage('Engineer added. Share their temporary credentials securely.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add engineer');
    } finally {
      setBusy(false);
    }
  }

  async function openSwapPreview(shiftId: string, toMemberId: string) {
    setSwapShiftId(shiftId);
    setSwapRecipientId(toMemberId);
    setSwapPreview(null);
    setSwapError('');
    if (!toMemberId) return;
    setBusy(true);
    try {
      const preview = await api.swaps.preview.query({ shiftId, toMemberId });
      setSwapPreview(preview);
    } catch (err) {
      setSwapError(
        err instanceof Error
          ? err.message
          : 'Recipient is unavailable for this shift',
      );
    } finally {
      setBusy(false);
    }
  }

  async function submitSwap() {
    if (!swapShiftId || !swapRecipientId) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await api.swaps.request.mutate({
        shiftId: swapShiftId,
        toMemberId: swapRecipientId,
      });
      setSwapShiftId(null);
      setSwapRecipientId('');
      setSwapPreview(null);
      await refresh(month);
      setMessage(
        'Handover request sent. The shift updates once the other engineer accepts.',
      );
    } catch (err) {
      setSwapError(
        err instanceof Error ? err.message : 'Could not send swap request',
      );
    } finally {
      setBusy(false);
    }
  }

  async function respondSwap(id: string, accept: boolean) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await api.swaps.respond.mutate({ id, accept });
      await refresh(month);
      setMessage(
        accept ? 'Swap accepted and rota updated.' : 'Swap request declined.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update swap');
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
  }

  if (checking) {
    return (
      <main className="center">
        <p className="muted">Opening Rota…</p>
      </main>
    );
  }

  if (!me) {
    return (
      <main className="login-wrap">
        <div className="login-brand">
          <div className="mark">R</div>
          <h1>Rota</h1>
          <p>
            Fair monthly on-call scheduling across India, the Gulf, Europe, and
            the US.
          </p>
          <ul className="login-points">
            <li>
              Respects every engineer’s local public holidays and 11-hour rest
              rule
            </li>
            <li>
              Shows every shift in your local time and the assignee’s local time
            </li>
            <li>Transparent fairness scoring and swap impact previews</li>
          </ul>
        </div>
        <div className="login-pane">
          <form className="login-card" onSubmit={signIn}>
            <h2>Sign in</h2>
            <p className="muted">
              Enter your team lead or engineer credentials.
            </p>
            <label className="field">
              Email
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@company.com"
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
            <ErrorNote message={error} />
            <button className="btn btn-full" disabled={busy}>
              {busy ? 'Signing in…' : 'Sign in'}
            </button>
          </form>
        </div>
      </main>
    );
  }

  const isLead = me.role === 'lead';
  const engineers = members.filter((m) => m.role === 'engineer');
  const byId = new Map(members.map((m) => [m.id, m]));
  const displayZone =
    timeView === 'coverage' && roster?.coverage?.timezone
      ? roster.coverage.timezone
      : viewerZone;

  const pendingSwaps = swaps.filter((s) => s.status === 'pending');
  const incomingSwaps = pendingSwaps.filter((s) => s.toUserId === me.id);
  const outgoingSwaps = pendingSwaps.filter((s) => s.fromUserId === me.id);

  // Live slot estimate for coverage form
  const spanHours =
    coverage.endHour > coverage.startHour
      ? coverage.endHour - coverage.startHour
      : 24 - coverage.startHour + coverage.endHour;
  const slotsPerDay =
    coverage.shiftHours > 0 ? Math.ceil(spanHours / coverage.shiftHours) : 0;
  const estimatedMonthlySlots = slotsPerDay * daysInMonth(month);
  const crossesMidnight = coverage.endHour <= coverage.startHour;

  const engineerLoads =
    roster?.loads.filter((l) => byId.get(l.memberId)?.role === 'engineer') ??
    [];
  const maxLoad = Math.max(...engineerLoads.map((l) => l.weightedLoad), 1);

  const filteredShifts = (roster?.shifts ?? []).filter((s) => {
    const member = s.memberId ? byId.get(s.memberId) : null;
    if (filter === 'mine' && s.memberId !== me.id) return false;
    if (filter === 'unfilled' && s.memberId) return false;
    if (
      filter === 'weekend' &&
      (!member || !isLocalWeekend(s.startsAt, member.timezone))
    )
      return false;
    if (
      filter === 'night' &&
      (!member || !isLocalNight(s.startsAt, s.endsAt, member.timezone))
    )
      return false;
    if (engineerFilter !== 'all' && s.memberId !== engineerFilter) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const nameMatch = (member?.name || 'unfilled').toLowerCase().includes(q);
      const reasonMatch = s.reason.toLowerCase().includes(q);
      if (!nameMatch && !reasonMatch) return false;
    }
    return true;
  });

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="mark">R</div>
          <span>Rota</span>
        </div>
        <nav aria-label="Primary">
          <button
            type="button"
            className={`nav-item ${tab === 'overview' ? 'active' : ''}`}
            onClick={() => setTab('overview')}
          >
            <span>Rota & Fairness</span>
          </button>
          {isLead && (
            <button
              type="button"
              className={`nav-item ${tab === 'plan' ? 'active' : ''}`}
              onClick={() => setTab('plan')}
            >
              <span>Coverage & Team</span>
            </button>
          )}
          <button
            type="button"
            className={`nav-item ${tab === 'swaps' ? 'active' : ''}`}
            onClick={() => setTab('swaps')}
          >
            <span>Swaps</span>
            {pendingSwaps.length > 0 && (
              <span className="nav-badge">{pendingSwaps.length}</span>
            )}
          </button>
        </nav>

        <div className="sidebar-bottom">
          <span className="avatar">{me.name.slice(0, 1)}</span>
          <div>
            <b>{me.name}</b>
            <small>{isLead ? 'Team lead' : 'On-call engineer'}</small>
          </div>
          <button type="button" className="text-button" onClick={signOut}>
            Sign out
          </button>
        </div>
      </aside>

      <div className="mobile-nav">
        <button
          type="button"
          className={`nav-item ${tab === 'overview' ? 'active' : ''}`}
          onClick={() => setTab('overview')}
        >
          Rota & Fairness
        </button>
        {isLead && (
          <button
            type="button"
            className={`nav-item ${tab === 'plan' ? 'active' : ''}`}
            onClick={() => setTab('plan')}
          >
            Coverage & Team
          </button>
        )}
        <button
          type="button"
          className={`nav-item ${tab === 'swaps' ? 'active' : ''}`}
          onClick={() => setTab('swaps')}
        >
          Swaps {pendingSwaps.length > 0 ? `(${pendingSwaps.length})` : ''}
        </button>
        <button type="button" className="nav-item" onClick={signOut}>
          Sign out
        </button>
      </div>

      <main className="main">
        <header className="topline">
          <span>WORKSPACE / ON-CALL OPERATIONS</span>
          <div className="tz-toggle" role="group" aria-label="Display timezone">
            <button
              type="button"
              className={timeView === 'viewer' ? 'active' : ''}
              onClick={() => setTimeView('viewer')}
            >
              My time ({viewerZone})
            </button>
            {roster?.coverage?.timezone && (
              <button
                type="button"
                className={timeView === 'coverage' ? 'active' : ''}
                onClick={() => setTimeView('coverage')}
              >
                Coverage ({roster.coverage.timezone})
              </button>
            )}
          </div>
        </header>

        <div className="title-row">
          <div>
            <p className="eyebrow">
              {tab === 'overview'
                ? 'MONTHLY SCHEDULE'
                : tab === 'plan'
                  ? 'CONFIGURATION'
                  : 'HANDOVERS'}
            </p>
            <h1>
              {tab === 'overview'
                ? 'On-call overview'
                : tab === 'plan'
                  ? 'Coverage & team'
                  : 'Shift swaps'}
            </h1>
            <p className="muted">
              {tab === 'overview'
                ? 'Inspect shift assignments, local times, and workload fairness across regions.'
                : tab === 'plan'
                  ? 'Configure daily coverage windows and manage regional team members.'
                  : 'Review pending handover requests and their impact on team fairness.'}
            </p>
          </div>
          <div className="month-controls">
            <button
              type="button"
              className="btn-icon"
              aria-label="Previous month"
              onClick={() => setMonth((m) => stepMonth(m, -1))}
            >
              ‹
            </button>
            <input
              type="month"
              className="month-input tabular"
              aria-label="Select month"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
            />
            <button
              type="button"
              className="btn-icon"
              aria-label="Next month"
              onClick={() => setMonth((m) => stepMonth(m, 1))}
            >
              ›
            </button>
          </div>
        </div>

        <ErrorNote message={error} />
        {message && (
          <div className="notice success" role="status">
            {message}
          </div>
        )}

        {isLead && pendingSwaps.length > 0 && tab === 'plan' && (
          <div className="notice warn">
            There{' '}
            {pendingSwaps.length === 1
              ? 'is 1 pending swap'
              : `are ${pendingSwaps.length} pending swaps`}
            . Resolve pending swaps before regenerating the {month} rota.
          </div>
        )}

        <div className="stats">
          <div className="stat">
            <span>Scheduled shifts</span>
            <strong>{roster?.shifts.length ?? '—'}</strong>
            <small>For {month}</small>
          </div>
          <div
            className={`stat ${roster && roster.unfilled > 0 ? 'stat-warn' : ''}`}
          >
            <span>Open coverage</span>
            <strong>{roster?.unfilled ?? '—'}</strong>
            <small>
              {roster?.unfilled ? 'Needs manual cover' : 'All slots filled'}
            </small>
          </div>
          <div className="stat">
            <span>Engineers</span>
            <strong>{engineers.length}</strong>
            <small>
              Across {new Set(engineers.map((m) => m.country)).size} countries
            </small>
          </div>
          <div className="stat">
            <span>Pending swaps</span>
            <strong>{pendingSwaps.length}</strong>
            <small>
              {incomingSwaps.length > 0
                ? `${incomingSwaps.length} awaiting your decision`
                : 'No action needed'}
            </small>
          </div>
        </div>

        {tab === 'overview' && (
          <>
            {roster && (
              <section className="panel">
                <div className="section-heading">
                  <div>
                    <p className="eyebrow">FAIRNESS</p>
                    <h2>Team load distribution</h2>
                  </div>
                  <span className="muted">
                    Weighted = shifts + 0.5 × weekend + 0.5 × night
                  </span>
                </div>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Engineer</th>
                        <th>Region</th>
                        <th>Shifts</th>
                        <th>Weekends</th>
                        <th>Nights</th>
                        <th>Weighted load</th>
                      </tr>
                    </thead>
                    <tbody>
                      {engineerLoads.map((l) => {
                        const person = byId.get(l.memberId);
                        const pct = Math.round(
                          (l.weightedLoad / maxLoad) * 100,
                        );
                        return (
                          <tr
                            key={l.memberId}
                            className={l.memberId === me.id ? 'mine' : ''}
                          >
                            <td>
                              <b>{l.name}</b>
                              {l.memberId === me.id && (
                                <span
                                  className="badge badge-ok"
                                  style={{ marginLeft: 8 }}
                                >
                                  You
                                </span>
                              )}
                            </td>
                            <td className="muted">
                              {person
                                ? `${person.country} · ${person.timezone}`
                                : '—'}
                            </td>
                            <td className="tabular">{l.shifts}</td>
                            <td className="tabular">{l.weekendShifts}</td>
                            <td className="tabular">{l.nightShifts}</td>
                            <td className="tabular">
                              <span
                                className="load-bar-track"
                                aria-hidden="true"
                              >
                                <span
                                  className="load-bar-fill"
                                  style={{ width: `${pct}%` }}
                                />
                              </span>
                              <strong>{l.weightedLoad.toFixed(1)}</strong>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            <section className="panel">
              <div className="section-heading">
                <div>
                  <p className="eyebrow">SCHEDULE</p>
                  <h2>Monthly rota</h2>
                </div>
                {isLead && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setTab('plan')}
                  >
                    {roster
                      ? 'Adjust coverage & regenerate'
                      : 'Configure & generate'}
                  </button>
                )}
              </div>

              {!roster ? (
                <div className="empty">
                  <h3>No rota generated for {month}</h3>
                  <p>
                    {isLead
                      ? 'Set your daily coverage window and team members to generate this month’s schedule.'
                      : 'The team lead has not generated this month’s schedule yet.'}
                  </p>
                  {isLead && (
                    <button
                      type="button"
                      className="btn"
                      style={{ marginTop: 14 }}
                      onClick={() => setTab('plan')}
                    >
                      Configure coverage
                    </button>
                  )}
                </div>
              ) : (
                <>
                  <div className="filter-bar">
                    <div className="filter-pills">
                      {(
                        [
                          ['all', 'All shifts'],
                          ...(!isLead ? [['mine', 'My shifts']] : []),
                          ['unfilled', `Unfilled (${roster.unfilled})`],
                          ['weekend', 'Weekends'],
                          ['night', 'Nights'],
                        ] as [ShiftFilter, string][]
                      ).map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          className={`filter-pill ${filter === key ? 'active' : ''}`}
                          onClick={() => setFilter(key)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <div className="filter-controls">
                      <select
                        className="filter-select"
                        aria-label="Filter by engineer"
                        value={engineerFilter}
                        onChange={(e) => setEngineerFilter(e.target.value)}
                      >
                        <option value="all">All engineers</option>
                        {engineers.map((eng) => (
                          <option key={eng.id} value={eng.id}>
                            {eng.name}
                          </option>
                        ))}
                      </select>
                      <input
                        type="search"
                        className="filter-input"
                        placeholder="Search reason or name…"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                      />
                    </div>
                  </div>

                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Start ({displayZone})</th>
                          <th>End ({displayZone})</th>
                          <th>Engineer</th>
                          <th>Engineer local time</th>
                          <th>Why assigned</th>
                          {!isLead && <th>Action</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {filteredShifts.length === 0 ? (
                          <tr>
                            <td
                              colSpan={isLead ? 5 : 6}
                              style={{ textAlign: 'center', padding: 28 }}
                            >
                              <span className="muted">
                                No shifts match the current filter.
                              </span>
                            </td>
                          </tr>
                        ) : (
                          filteredShifts.map((s) => {
                            const member = s.memberId
                              ? byId.get(s.memberId)
                              : null;
                            const weekend = member
                              ? isLocalWeekend(s.startsAt, member.timezone)
                              : false;
                            const night = member
                              ? isLocalNight(
                                  s.startsAt,
                                  s.endsAt,
                                  member.timezone,
                                )
                              : false;
                            const isMine = s.memberId === me.id;
                            const isFuture =
                              new Date(s.startsAt).getTime() > Date.now();
                            const hasPending = pendingSwaps.some(
                              (sw) => sw.shiftId === s.id,
                            );
                            const isSwappingThis = swapShiftId === s.id;

                            return (
                              <tr
                                key={s.id}
                                className={`${!member ? 'unfilled' : ''} ${isMine ? 'mine' : ''}`}
                              >
                                <td className="tabular">
                                  {formatDateTime(s.startsAt, displayZone)}
                                </td>
                                <td className="tabular">
                                  {formatDateTime(s.endsAt, displayZone)}
                                </td>
                                <td>
                                  <b>{member?.name || 'Unfilled'}</b>
                                  <div className="badges-row">
                                    {!member && (
                                      <span className="badge badge-warn">
                                        Needs cover
                                      </span>
                                    )}
                                    {isMine && (
                                      <span className="badge badge-ok">
                                        You
                                      </span>
                                    )}
                                    {weekend && (
                                      <span className="badge badge-weekend">
                                        Weekend
                                      </span>
                                    )}
                                    {night && (
                                      <span className="badge badge-night">
                                        Night
                                      </span>
                                    )}
                                    {hasPending && (
                                      <span className="badge badge-warn">
                                        Swap pending
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td className="tabular">
                                  {member ? (
                                    <>
                                      <div>
                                        {formatDateTime(
                                          s.startsAt,
                                          member.timezone,
                                        )}{' '}
                                        –{' '}
                                        {formatDateTime(
                                          s.endsAt,
                                          member.timezone,
                                        )}
                                      </div>
                                      <small className="muted">
                                        {member.timezone}
                                      </small>
                                    </>
                                  ) : (
                                    '—'
                                  )}
                                </td>
                                <td className="reason">{s.reason}</td>
                                {!isLead && (
                                  <td>
                                    {isMine && isFuture && !hasPending && (
                                      <button
                                        type="button"
                                        className="btn btn-secondary btn-sm"
                                        onClick={() =>
                                          isSwappingThis
                                            ? setSwapShiftId(null)
                                            : openSwapPreview(s.id, '')
                                        }
                                      >
                                        {isSwappingThis ? 'Close' : 'Swap'}
                                      </button>
                                    )}
                                    {isSwappingThis && (
                                      <div className="swap-preview-box">
                                        <label
                                          className="field"
                                          style={{ marginBottom: 8 }}
                                        >
                                          Hand over to
                                          <select
                                            value={swapRecipientId}
                                            onChange={(e) =>
                                              openSwapPreview(
                                                s.id,
                                                e.target.value,
                                              )
                                            }
                                          >
                                            <option value="">
                                              Choose engineer…
                                            </option>
                                            {engineers
                                              .filter((eng) => eng.id !== me.id)
                                              .map((eng) => (
                                                <option
                                                  key={eng.id}
                                                  value={eng.id}
                                                >
                                                  {eng.name} ({eng.timezone})
                                                </option>
                                              ))}
                                          </select>
                                        </label>
                                        {swapError && (
                                          <div className="notice error">
                                            {swapError}
                                          </div>
                                        )}
                                        {swapPreview && (
                                          <>
                                            <h4>Effect before sending</h4>
                                            <div className="swap-deltas tabular">
                                              <div>
                                                Open coverage:{' '}
                                                {swapPreview.coverage.before} →{' '}
                                                <b>
                                                  {swapPreview.coverage.after}
                                                </b>
                                              </div>
                                              {swapPreview.after
                                                .filter(
                                                  (l) =>
                                                    l.memberId === me.id ||
                                                    l.memberId ===
                                                      swapRecipientId,
                                                )
                                                .map((l) => {
                                                  const before =
                                                    swapPreview.before.find(
                                                      (b) =>
                                                        b.memberId ===
                                                        l.memberId,
                                                    )!;
                                                  return (
                                                    <div key={l.memberId}>
                                                      {l.name}:{' '}
                                                      {before.weightedLoad.toFixed(
                                                        1,
                                                      )}{' '}
                                                      →{' '}
                                                      <b>
                                                        {l.weightedLoad.toFixed(
                                                          1,
                                                        )}
                                                      </b>{' '}
                                                      load
                                                    </div>
                                                  );
                                                })}
                                            </div>
                                            <button
                                              type="button"
                                              className="btn btn-sm"
                                              disabled={busy}
                                              onClick={submitSwap}
                                            >
                                              {busy
                                                ? 'Sending…'
                                                : 'Send swap request'}
                                            </button>
                                          </>
                                        )}
                                      </div>
                                    )}
                                  </td>
                                )}
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </section>
          </>
        )}

        {tab === 'plan' && isLead && (
          <div className="columns">
            <section className="panel">
              <div className="section-heading">
                <div>
                  <p className="eyebrow">01 / COVERAGE</p>
                  <h2>Daily coverage window</h2>
                </div>
              </div>
              <p className="muted">
                Choose a quick preset or set custom hours in the coverage
                timezone. A lower end hour crosses midnight into the next day.
              </p>

              <div className="preset-row">
                {COVERAGE_PRESETS.map((p) => {
                  const active =
                    coverage.startHour === p.startHour &&
                    coverage.endHour === p.endHour &&
                    coverage.shiftHours === p.shiftHours;
                  return (
                    <button
                      key={p.label}
                      type="button"
                      className={`preset-chip ${active ? 'active' : ''}`}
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
                  );
                })}
              </div>

              <form onSubmit={generateRota}>
                <label className="field">
                  Coverage time zone (IANA)
                  <input
                    list="tz-options"
                    value={zone}
                    onChange={(e) => setZone(e.target.value)}
                    placeholder="Europe/London"
                    required
                  />
                  <datalist id="tz-options">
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
                    From hour ({formatHour(coverage.startHour)})
                    <input
                      type="number"
                      min="0"
                      max="23"
                      value={coverage.startHour}
                      onChange={(e) =>
                        setCoverage({
                          ...coverage,
                          startHour: Number(e.target.value),
                        })
                      }
                    />
                  </label>
                  <label className="field">
                    To hour ({formatHour(coverage.endHour)}
                    {crossesMidnight ? ' +1d' : ''})
                    <input
                      type="number"
                      min="0"
                      max="24"
                      value={coverage.endHour}
                      onChange={(e) =>
                        setCoverage({
                          ...coverage,
                          endHour: Number(e.target.value),
                        })
                      }
                    />
                  </label>
                  <label className="field">
                    Shift length (hrs)
                    <input
                      type="number"
                      min="1"
                      max="12"
                      value={coverage.shiftHours}
                      onChange={(e) =>
                        setCoverage({
                          ...coverage,
                          shiftHours: Number(e.target.value),
                        })
                      }
                    />
                  </label>
                </div>

                <div className="coverage-summary tabular">
                  <span>
                    Window:{' '}
                    <b>
                      {formatHour(coverage.startHour)} –{' '}
                      {formatHour(coverage.endHour)}
                      {crossesMidnight ? ' (+1 day)' : ''}
                    </b>
                  </span>
                  <span>
                    <b>{slotsPerDay}</b> shifts/day ·{' '}
                    <b>{estimatedMonthlySlots}</b> shifts in {month}
                  </span>
                </div>

                <button
                  className="btn btn-full"
                  disabled={busy || pendingSwaps.length > 0}
                >
                  {busy
                    ? 'Generating schedule…'
                    : roster
                      ? `Regenerate ${month} rota`
                      : `Generate ${month} rota`}
                </button>
              </form>
            </section>

            <section className="panel">
              <div className="section-heading">
                <div>
                  <p className="eyebrow">02 / PEOPLE</p>
                  <h2>On-call team</h2>
                </div>
                <span className="count-pill">{engineers.length} engineers</span>
              </div>

              <div className="people-list">
                {engineers.map((m) => (
                  <div className="person" key={m.id}>
                    <span className="avatar">{m.name[0]}</span>
                    <div>
                      <b>{m.name}</b>
                      <small>
                        {m.country} · {m.timezone}
                        {m.manualHolidays.length > 0
                          ? ` · ${m.manualHolidays.length} manual holiday(s)`
                          : ''}
                      </small>
                    </div>
                    <span className="person-time" title="Current local time">
                      {formatClock(m.timezone)}
                    </span>
                  </div>
                ))}
              </div>

              <details>
                <summary>+ Add engineer</summary>
                <form className="member-form" onSubmit={addMember}>
                  <label className="field">
                    Region preset
                    <select
                      value=""
                      onChange={(e) => {
                        const preset = REGION_PRESETS.find(
                          (r) => r.timezone === e.target.value,
                        );
                        if (preset) {
                          setMemberForm({
                            ...memberForm,
                            timezone: preset.timezone,
                            country: preset.country,
                          });
                        }
                      }}
                    >
                      <option value="">
                        Choose a common region or enter manually below…
                      </option>
                      {REGION_PRESETS.map((r) => (
                        <option key={r.timezone} value={r.timezone}>
                          {r.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="form-row">
                    <label className="field">
                      Full name
                      <input
                        required
                        value={memberForm.name}
                        onChange={(e) =>
                          setMemberForm({ ...memberForm, name: e.target.value })
                        }
                        placeholder="Priya Nair"
                      />
                    </label>
                    <label className="field">
                      Email
                      <input
                        required
                        type="email"
                        value={memberForm.email}
                        onChange={(e) =>
                          setMemberForm({
                            ...memberForm,
                            email: e.target.value,
                          })
                        }
                        placeholder="priya@company.com"
                      />
                    </label>
                  </div>
                  <label className="field">
                    Temporary password
                    <input
                      required
                      type="password"
                      minLength={12}
                      value={memberForm.password}
                      onChange={(e) =>
                        setMemberForm({
                          ...memberForm,
                          password: e.target.value,
                        })
                      }
                      placeholder="Minimum 12 characters"
                    />
                  </label>
                  <div className="form-row">
                    <label className="field">
                      Time zone (IANA)
                      <input
                        required
                        value={memberForm.timezone}
                        onChange={(e) =>
                          setMemberForm({
                            ...memberForm,
                            timezone: e.target.value,
                          })
                        }
                      />
                    </label>
                    <label className="field">
                      Country (ISO-2)
                      <input
                        required
                        maxLength={2}
                        value={memberForm.country}
                        onChange={(e) =>
                          setMemberForm({
                            ...memberForm,
                            country: e.target.value,
                          })
                        }
                      />
                    </label>
                  </div>
                  <label className="field">
                    Manual holidays (optional)
                    <input
                      value={memberForm.manualHolidays}
                      onChange={(e) =>
                        setMemberForm({
                          ...memberForm,
                          manualHolidays: e.target.value,
                        })
                      }
                      placeholder="2026-11-08, 2026-12-25"
                    />
                    <span className="field-hint">
                      Comma-separated YYYY-MM-DD dates for regional holidays.
                    </span>
                  </label>
                  <button className="btn btn-full" disabled={busy}>
                    {busy ? 'Adding…' : 'Add engineer'}
                  </button>
                </form>
              </details>
            </section>
          </div>
        )}

        {tab === 'swaps' && (
          <div className="swap-grid">
            {incomingSwaps.length > 0 && (
              <section className="panel">
                <div className="section-heading">
                  <div>
                    <p className="eyebrow">ACTION REQUIRED</p>
                    <h2>Incoming handover requests</h2>
                  </div>
                </div>
                <div className="swap-grid">
                  {incomingSwaps.map((s) => (
                    <div key={s.id} className="swap-item">
                      <div>
                        <b className="tabular">
                          {formatDateTime(s.startsAt, displayZone)} –{' '}
                          {formatDateTime(s.endsAt, displayZone)}
                        </b>
                        <div
                          className="muted"
                          style={{ fontSize: 12, marginTop: 4 }}
                        >
                          Requested by {s.fromName}
                        </div>
                      </div>
                      <div className="swap-actions">
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={busy}
                          onClick={() => respondSwap(s.id, true)}
                        >
                          Accept
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={busy}
                          onClick={() => respondSwap(s.id, false)}
                        >
                          Decline
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            <section className="panel">
              <div className="section-heading">
                <div>
                  <p className="eyebrow">ACTIVITY</p>
                  <h2>{isLead ? 'Team swap requests' : 'Your swap history'}</h2>
                </div>
                <span className="count-pill">{swaps.length} total</span>
              </div>

              {swaps.length === 0 ? (
                <div className="empty">
                  <h3>No swap requests yet</h3>
                  <p>
                    {isLead
                      ? 'Engineers can request shift handovers from the mobile app or web.'
                      : 'Open the Rota & Fairness tab and click Swap on any of your upcoming shifts.'}
                  </p>
                </div>
              ) : (
                <div className="swap-grid">
                  {swaps.map((s) => (
                    <div key={s.id} className="swap-item">
                      <div>
                        <b className="tabular">
                          {formatDateTime(s.startsAt, displayZone)} –{' '}
                          {formatDateTime(s.endsAt, displayZone)}
                        </b>
                        <div
                          className="muted"
                          style={{ fontSize: 12, marginTop: 4 }}
                        >
                          {s.fromName} → {s.toName}
                        </div>
                      </div>
                      <span
                        className={`badge ${
                          s.status === 'accepted'
                            ? 'badge-ok'
                            : s.status === 'declined'
                              ? 'badge-err'
                              : 'badge-warn'
                        }`}
                      >
                        {s.status}
                      </span>
                    </div>
                  ))}
                </div>
              )}
              {outgoingSwaps.length > 0 && (
                <p
                  className="muted"
                  style={{ fontSize: 12, marginTop: 12, marginBottom: 0 }}
                >
                  Shifts only change ownership after the receiving engineer
                  accepts.
                </p>
              )}
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
