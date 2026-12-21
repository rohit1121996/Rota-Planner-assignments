import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Coverage, Member, Shift } from './scheduler';

const path = process.env.DATABASE_PATH || './apps/api/data/rota.sqlite';
mkdirSync(dirname(path), { recursive: true });
export const db = new Database(path, { create: true });
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
db.exec(`
 CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('lead','engineer')),
  timezone TEXT NOT NULL, country TEXT NOT NULL, manual_holidays TEXT NOT NULL DEFAULT '[]');
 CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires_at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS rotas (id TEXT PRIMARY KEY, month TEXT NOT NULL UNIQUE, coverage TEXT NOT NULL, created_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS shifts (id TEXT PRIMARY KEY, rota_id TEXT NOT NULL REFERENCES rotas(id) ON DELETE CASCADE,
  starts_at TEXT NOT NULL, ends_at TEXT NOT NULL, member_id TEXT REFERENCES users(id), reason TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS swaps (id TEXT PRIMARY KEY, shift_id TEXT NOT NULL REFERENCES shifts(id), from_user_id TEXT NOT NULL REFERENCES users(id),
  to_user_id TEXT NOT NULL REFERENCES users(id), status TEXT NOT NULL CHECK(status IN ('pending','accepted','declined')),
  created_at TEXT NOT NULL, resolved_at TEXT);
 CREATE UNIQUE INDEX IF NOT EXISTS one_pending_swap_per_shift ON swaps(shift_id) WHERE status = 'pending';
 CREATE TABLE IF NOT EXISTS holiday_cache (country TEXT NOT NULL, year INTEGER NOT NULL, data TEXT NOT NULL,
  fetched_at INTEGER NOT NULL, PRIMARY KEY(country, year));
`);

export type User = Member & { email: string; role: 'lead' | 'engineer'; passwordHash: string };
type UserRow = { id: string; name: string; email: string; role: 'lead' | 'engineer'; timezone: string; country: string; password_hash: string; manual_holidays: string };
export const publicUser = (u: User) => ({ id: u.id, name: u.name, email: u.email, role: u.role, timezone: u.timezone, country: u.country, manualHolidays: u.manualHolidays });
const mapUser = (r: UserRow): User => ({ id: r.id, name: r.name, email: r.email, role: r.role, timezone: r.timezone, country: r.country, passwordHash: r.password_hash, manualHolidays: JSON.parse(r.manual_holidays) });
export function getUser(id: string) { const r = db.query('SELECT * FROM users WHERE id = ?').get(id) as UserRow | null; return r ? mapUser(r) : null; }
export function getUserByEmail(email: string) { const r = db.query('SELECT * FROM users WHERE email = ?').get(email.toLowerCase()) as UserRow | null; return r ? mapUser(r) : null; }
export function users() { return (db.query('SELECT * FROM users ORDER BY name').all() as UserRow[]).map(mapUser); }
export function addUser(u: User) {
  db.query('INSERT INTO users VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(u.id, u.name, u.email.toLowerCase(), u.passwordHash, u.role, u.timezone, u.country, JSON.stringify(u.manualHolidays));
}
export function getRota(month: string) {
  const row = db.query('SELECT * FROM rotas WHERE month = ?').get(month) as { id: string; month: string; coverage: string; created_at: string } | null;
  if (!row) return null;
  const shifts = (db.query('SELECT * FROM shifts WHERE rota_id = ? ORDER BY starts_at').all(row.id) as { id: string; starts_at: string; ends_at: string; member_id: string | null; reason: string }[])
    .map(s => ({ id: s.id, startsAt: s.starts_at, endsAt: s.ends_at, memberId: s.member_id, reason: s.reason }));
  return { id: row.id, month: row.month, coverage: JSON.parse(row.coverage) as Coverage, createdAt: row.created_at, shifts };
}
export function saveRota(c: Coverage, shifts: Shift[]) {
  const id = crypto.randomUUID();
  db.transaction(() => {
    const old = db.query('SELECT id FROM rotas WHERE month = ?').get(c.month) as { id: string } | null;
    if (old) {
      const pending = db.query("SELECT COUNT(*) as count FROM swaps WHERE status = 'pending' AND shift_id IN (SELECT id FROM shifts WHERE rota_id = ?)").get(old.id) as { count: number };
      if (pending.count) throw new Error('Resolve pending swaps before regenerating this month');
      db.query('DELETE FROM swaps WHERE shift_id IN (SELECT id FROM shifts WHERE rota_id = ?)').run(old.id);
      db.query('DELETE FROM rotas WHERE id = ?').run(old.id);
    }
    db.query('INSERT INTO rotas VALUES (?, ?, ?, ?)').run(id, c.month, JSON.stringify(c), new Date().toISOString());
    const insert = db.query('INSERT INTO shifts VALUES (?, ?, ?, ?, ?, ?)');
    for (const s of shifts) insert.run(s.id, id, s.startsAt, s.endsAt, s.memberId, s.reason);
  })();
  return getRota(c.month)!;
}

export async function seed() {
  if (users().length) return;
  const leadEmail = process.env.SEED_LEAD_EMAIL || 'lead@example.com';
  const leadPassword = process.env.SEED_LEAD_PASSWORD || 'change-this-before-deploying';
  if (leadPassword.length < 12) throw new Error('SEED_LEAD_PASSWORD must be at least 12 characters');
  if (process.env.NODE_ENV === 'production' && leadPassword === 'change-this-before-deploying') throw new Error('Set SEED_LEAD_PASSWORD before production startup');
  const examples = [
    ['Riya Shah', 'riya@example.com', 'Asia/Kolkata', 'IN'],
    ['Omar Al Farsi', 'omar@example.com', 'Asia/Dubai', 'AE'],
    ['Lea Müller', 'lea@example.com', 'Europe/Berlin', 'DE'],
    ['Sofia Rossi', 'sofia@example.com', 'Europe/Rome', 'IT'],
    ['Alex Morgan', 'alex@example.com', 'America/New_York', 'US'],
    ['Sam Rivera', 'sam@example.com', 'America/Los_Angeles', 'US']
  ];
  const hash = await Bun.password.hash(leadPassword, { algorithm: 'argon2id' });
  addUser({ id: crypto.randomUUID(), name: 'Morgan Lee', email: leadEmail, passwordHash: hash, role: 'lead', timezone: 'Europe/London', country: 'GB', manualHolidays: [] });
  for (const [name, email, timezone, country] of examples) addUser({ id: crypto.randomUUID(), name, email, timezone, country, passwordHash: hash, role: 'engineer', manualHolidays: [] });
}
