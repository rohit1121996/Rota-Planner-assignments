import { db } from './database';
import type { Coverage, Member, Shift } from './scheduler';

const schema = `
 CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('lead','engineer')),
  timezone TEXT NOT NULL, country TEXT NOT NULL, manual_holidays TEXT NOT NULL DEFAULT '[]',
  active INTEGER NOT NULL DEFAULT 1);
 CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires_at BIGINT NOT NULL);
 CREATE TABLE IF NOT EXISTS rotas (id TEXT PRIMARY KEY, month TEXT NOT NULL UNIQUE, coverage TEXT NOT NULL, created_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS shifts (id TEXT PRIMARY KEY, rota_id TEXT NOT NULL REFERENCES rotas(id) ON DELETE CASCADE,
  starts_at TEXT NOT NULL, ends_at TEXT NOT NULL, member_id TEXT REFERENCES users(id), reason TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS swaps (id TEXT PRIMARY KEY, shift_id TEXT NOT NULL REFERENCES shifts(id), from_user_id TEXT NOT NULL REFERENCES users(id),
  to_user_id TEXT NOT NULL REFERENCES users(id), status TEXT NOT NULL CHECK(status IN ('pending','accepted','declined')),
  created_at TEXT NOT NULL, resolved_at TEXT, resolution_actor_id TEXT REFERENCES users(id),
  resolution_mode TEXT, resolution_reason TEXT);
 CREATE UNIQUE INDEX IF NOT EXISTS one_pending_swap_per_shift ON swaps(shift_id) WHERE status = 'pending';
 CREATE TABLE IF NOT EXISTS holiday_cache (country TEXT NOT NULL, year INTEGER NOT NULL, data TEXT NOT NULL,
  fetched_at BIGINT NOT NULL, PRIMARY KEY(country, year));
`;
export async function initDb() {
  if (!process.env.DATABASE_URL)
    await db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  await db.exec(schema);
  if (process.env.DATABASE_URL) {
    await db.exec('ALTER TABLE users ADD COLUMN IF NOT EXISTS active INTEGER NOT NULL DEFAULT 1;');
    await db.exec('ALTER TABLE swaps ADD COLUMN IF NOT EXISTS resolution_actor_id TEXT REFERENCES users(id);');
    await db.exec('ALTER TABLE swaps ADD COLUMN IF NOT EXISTS resolution_mode TEXT;');
    await db.exec('ALTER TABLE swaps ADD COLUMN IF NOT EXISTS resolution_reason TEXT;');
  } else {
    const columns = (await db.query('PRAGMA table_info(users)').all()) as { name: string }[];
    if (!columns.some((column) => column.name === 'active'))
      await db.exec('ALTER TABLE users ADD COLUMN active INTEGER NOT NULL DEFAULT 1;');
    const swapColumns = (await db.query('PRAGMA table_info(swaps)').all()) as { name: string }[];
    for (const [name, definition] of [
      ['resolution_actor_id', 'TEXT REFERENCES users(id)'],
      ['resolution_mode', 'TEXT'],
      ['resolution_reason', 'TEXT'],
    ]) {
      if (!swapColumns.some((column) => column.name === name))
        await db.exec(`ALTER TABLE swaps ADD COLUMN ${name} ${definition};`);
    }
  }
  // Earlier releases allowed only the recipient to resolve a request.
  await db.query("UPDATE swaps SET resolution_actor_id = to_user_id, resolution_mode = 'peer' WHERE status IN ('accepted', 'declined') AND resolution_actor_id IS NULL").run();
}

export type User = Member & {
  email: string;
  role: 'lead' | 'engineer';
  passwordHash: string;
  active: boolean;
};
type UserRow = {
  id: string;
  name: string;
  email: string;
  role: 'lead' | 'engineer';
  timezone: string;
  country: string;
  password_hash: string;
  manual_holidays: string;
  active: number | string;
};
export const publicUser = (u: User) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  role: u.role,
  timezone: u.timezone,
  country: u.country,
  manualHolidays: u.manualHolidays,
  active: u.active,
});
const mapUser = (r: UserRow): User => ({
  id: r.id,
  name: r.name,
  email: r.email,
  role: r.role,
  timezone: r.timezone,
  country: r.country,
  passwordHash: r.password_hash,
  manualHolidays: JSON.parse(r.manual_holidays),
  active: Number(r.active) === 1,
});
export async function getUser(id: string) {
  const r = (await db
    .query('SELECT * FROM users WHERE id = ?')
    .get(id)) as UserRow | null;
  return r ? mapUser(r) : null;
}
export async function getUserByEmail(email: string) {
  const r = (await db
    .query('SELECT * FROM users WHERE email = ?')
    .get(email.toLowerCase())) as UserRow | null;
  return r ? mapUser(r) : null;
}
export async function users() {
  return (
    (await db.query('SELECT * FROM users ORDER BY name').all()) as UserRow[]
  ).map(mapUser);
}
export async function addUser(u: User) {
  await db
    .query('INSERT INTO users (id, name, email, password_hash, role, timezone, country, manual_holidays, active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(
      u.id,
      u.name,
      u.email.toLowerCase(),
      u.passwordHash,
      u.role,
      u.timezone,
      u.country,
      JSON.stringify(u.manualHolidays),
      u.active ? 1 : 0,
    );
}
export async function updateUser(
  id: string,
  input: Pick<User, 'name' | 'email' | 'timezone' | 'country' | 'manualHolidays'>,
) {
  await db
    .query(
      'UPDATE users SET name = ?, email = ?, timezone = ?, country = ?, manual_holidays = ? WHERE id = ? AND role = ?',
    )
    .run(
      input.name,
      input.email.toLowerCase(),
      input.timezone,
      input.country,
      JSON.stringify(input.manualHolidays),
      id,
      'engineer',
    );
  return getUser(id);
}
export async function setUserActive(id: string, active: boolean) {
  await db.query('UPDATE users SET active = ? WHERE id = ? AND role = ?').run(active ? 1 : 0, id, 'engineer');
  if (!active) await db.query('DELETE FROM sessions WHERE user_id = ?').run(id);
  return getUser(id);
}
export async function getRota(month: string) {
  const row = (await db
    .query('SELECT * FROM rotas WHERE month = ?')
    .get(month)) as {
    id: string;
    month: string;
    coverage: string;
    created_at: string;
  } | null;
  if (!row) return null;
  const shifts = (
    (await db
      .query('SELECT * FROM shifts WHERE rota_id = ? ORDER BY starts_at')
      .all(row.id)) as {
      id: string;
      starts_at: string;
      ends_at: string;
      member_id: string | null;
      reason: string;
    }[]
  ).map((s) => ({
    id: s.id,
    startsAt: s.starts_at,
    endsAt: s.ends_at,
    memberId: s.member_id,
    reason: s.reason,
  }));
  return {
    id: row.id,
    month: row.month,
    coverage: JSON.parse(row.coverage) as Coverage,
    createdAt: row.created_at,
    shifts,
  };
}
export async function saveRota(c: Coverage, shifts: Shift[]) {
  const id = crypto.randomUUID();
  await db.transaction(async () => {
    const old = (await db
      .query('SELECT id FROM rotas WHERE month = ?')
      .get(c.month)) as { id: string } | null;
    if (old) {
      const history = (await db
        .query(
          'SELECT COUNT(*) as count FROM swaps WHERE shift_id IN (SELECT id FROM shifts WHERE rota_id = ?)',
        )
        .get(old.id)) as { count: number | string };
      if (Number(history.count) > 0)
        throw new Error('This month has swap history. Its rota cannot be regenerated without erasing the audit log.');
      await db.query('DELETE FROM rotas WHERE id = ?').run(old.id);
    }
    await db
      .query('INSERT INTO rotas VALUES (?, ?, ?, ?)')
      .run(id, c.month, JSON.stringify(c), new Date().toISOString());
    const insert = db.query('INSERT INTO shifts VALUES (?, ?, ?, ?, ?, ?)');
    for (const s of shifts)
      await insert.run(s.id, id, s.startsAt, s.endsAt, s.memberId, s.reason);
  });
  return (await getRota(c.month))!;
}

export async function seed() {
  if ((await users()).length) return;
  const leadEmail = process.env.SEED_LEAD_EMAIL || 'lead@example.com';
  const leadPassword =
    process.env.SEED_LEAD_PASSWORD || 'change-this-before-deploying';
  if (leadPassword.length < 12)
    throw new Error('SEED_LEAD_PASSWORD must be at least 12 characters');
  if (
    process.env.NODE_ENV === 'production' &&
    leadPassword === 'change-this-before-deploying'
  )
    throw new Error('Set SEED_LEAD_PASSWORD before production startup');
  const examples = [
    ['Riya Shah', 'riya@example.com', 'Asia/Kolkata', 'IN'],
    ['Aarav Patel', 'aarav@example.com', 'Asia/Kolkata', 'IN'],
    ['Omar Al Farsi', 'omar@example.com', 'Asia/Dubai', 'AE'],
    ['Lea Müller', 'lea@example.com', 'Europe/Berlin', 'DE'],
    ['Sofia Rossi', 'sofia@example.com', 'Europe/Rome', 'IT'],
    ['Alex Morgan', 'alex@example.com', 'America/New_York', 'US'],
    ['Sam Rivera', 'sam@example.com', 'America/Los_Angeles', 'US'],
  ];
  const hash = await Bun.password.hash(leadPassword, { algorithm: 'argon2id' });
  await addUser({
    id: crypto.randomUUID(),
    name: 'Morgan Lee',
    email: leadEmail,
    passwordHash: hash,
    role: 'lead',
    timezone: 'Europe/London',
    country: 'GB',
    manualHolidays: [],
    active: true,
  });
  for (const [name, email, timezone, country] of examples)
    await addUser({
      id: crypto.randomUUID(),
      name,
      email,
      timezone,
      country,
      passwordHash: hash,
      role: 'engineer',
      manualHolidays: [],
      active: true,
    });
}
