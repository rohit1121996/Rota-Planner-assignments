import { initTRPC, TRPCError } from '@trpc/server';
import { z } from 'zod';
import { createHash, randomBytes } from 'node:crypto';
import { db, addUser, getRota, getUser, getUserByEmail, publicUser, saveRota, users, type User } from './db';
import { generate, loads, previewHandover, validZone, type Coverage } from './scheduler';
import { holidaysFor } from './holidays';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
export function newSession(userId: string) {
  const token = randomBytes(32).toString('base64url');
  db.query('INSERT INTO sessions VALUES (?, ?, ?)').run(sha(token), userId, Date.now() + 14 * 86400_000);
  return token;
}
export function revokeSession(token: string) { db.query('DELETE FROM sessions WHERE token_hash = ?').run(sha(token)); }
export function userFromToken(token?: string): User | null {
  if (!token) return null;
  const row = db.query('SELECT user_id FROM sessions WHERE token_hash = ? AND expires_at > ?').get(sha(token), Date.now()) as { user_id: string } | null;
  return row ? getUser(row.user_id) : null;
}
export function tokenFromRequest(req: Request) {
  const bearer = req.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
  const cookie = req.headers.get('cookie')?.split('; ').find(v => v.startsWith('rota_session='))?.slice('rota_session='.length);
  return bearer || cookie;
}
export type Context = { user: User | null };
const t = initTRPC.context<Context>().create();
const protectedProcedure = t.procedure.use(({ ctx, next }) => {
  if (!ctx.user) throw new TRPCError({ code: 'UNAUTHORIZED' });
  return next({ ctx: { user: ctx.user } });
});
const leadProcedure = protectedProcedure.use(({ ctx, next }) => {
  if (ctx.user.role !== 'lead') throw new TRPCError({ code: 'FORBIDDEN' });
  return next({ ctx });
});
const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const coverageSchema = z.object({ month: monthSchema, timezone: z.string().refine(validZone), startHour: z.number().int().min(0).max(23), endHour: z.number().int().min(0).max(24), shiftHours: z.number().int().min(1).max(12) }).refine(v => v.startHour !== v.endHour);
const swapInput = z.object({ shiftId: z.string().uuid(), toMemberId: z.string().uuid() });

function monthResult(month: string) {
  const rota = getRota(month);
  if (!rota) return null;
  return { ...rota, loads: loads(rota.shifts, users()), members: users().map(publicUser), unfilled: rota.shifts.filter(s => !s.memberId).length };
}
function requireShift(shiftId: string) {
  const row = db.query('SELECT rota_id, member_id, starts_at FROM shifts WHERE id = ?').get(shiftId) as { rota_id: string; member_id: string | null; starts_at: string } | null;
  if (!row) throw new TRPCError({ code: 'NOT_FOUND' });
  const rota = db.query('SELECT month FROM rotas WHERE id = ?').get(row.rota_id) as { month: string };
  return { ...row, month: rota.month };
}
function errorMessage(e: unknown) { return e instanceof Error ? e.message : 'Operation failed'; }

export const appRouter = t.router({
  auth: t.router({
    me: protectedProcedure.query(({ ctx }) => publicUser(ctx.user)),
    mobileLogin: t.procedure.input(z.object({ email: z.email(), password: z.string() })).mutation(async ({ input }) => {
      const user = getUserByEmail(input.email);
      if (!user || !await Bun.password.verify(input.password, user.passwordHash)) throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Invalid email or password' });
      if (user.role !== 'engineer') throw new TRPCError({ code: 'FORBIDDEN', message: 'Mobile access is for engineers' });
      return { token: newSession(user.id), user: publicUser(user) };
    }),
    logout: protectedProcedure.mutation(({ ctx }) => {
      db.query('DELETE FROM sessions WHERE user_id = ?').run(ctx.user.id);
      return { ok: true };
    })
  }),
  members: t.router({
    list: protectedProcedure.query(() => users().map(publicUser)),
    add: leadProcedure.input(z.object({ name: z.string().min(2).max(100), email: z.email(), password: z.string().min(12), timezone: z.string().refine(validZone), country: z.string().regex(/^[A-Z]{2}$/), manualHolidays: z.array(z.iso.date()).default([]) })).mutation(async ({ input }) => {
      if (getUserByEmail(input.email)) throw new TRPCError({ code: 'CONFLICT', message: 'Email already exists' });
      const id = crypto.randomUUID();
      addUser({ ...input, id, role: 'engineer', passwordHash: await Bun.password.hash(input.password, { algorithm: 'argon2id' }) });
      return publicUser(getUser(id)!);
    })
  }),
  rota: t.router({
    get: protectedProcedure.input(z.object({ month: monthSchema })).query(({ input }) => monthResult(input.month)),
    generate: leadProcedure.input(coverageSchema).mutation(async ({ input }) => {
      const members = users().filter(u => u.role === 'engineer');
      if (!members.length) throw new TRPCError({ code: 'BAD_REQUEST', message: 'Add an engineer first' });
      const { sets, warnings } = await holidaysFor(members, input.month);
      // Unsupported countries must be explicitly resolved before generation.
      if (warnings.length) throw new TRPCError({ code: 'PRECONDITION_FAILED', message: warnings.join(' ') });
      try { saveRota(input as Coverage, generate(input, members, sets)); }
      catch (e) { throw new TRPCError({ code: 'BAD_REQUEST', message: errorMessage(e) }); }
      return monthResult(input.month)!;
    })
  }),
  swaps: t.router({
    preview: protectedProcedure.input(swapInput).query(async ({ input }) => {
      const { month } = requireShift(input.shiftId);
      const rota = getRota(month)!;
      const members = users().filter(u => u.role === 'engineer');
      const { sets } = await holidaysFor(members, month);
      try { return previewHandover(input.shiftId, input.toMemberId, rota.shifts, members, sets); }
      catch (e) { throw new TRPCError({ code: 'BAD_REQUEST', message: errorMessage(e) }); }
    }),
    request: protectedProcedure.input(swapInput).mutation(async ({ ctx, input }) => {
      const shift = requireShift(input.shiftId);
      if (ctx.user.role !== 'engineer' || shift.member_id !== ctx.user.id) throw new TRPCError({ code: 'FORBIDDEN', message: 'Only the shift owner can request a swap' });
      if (new Date(shift.starts_at).getTime() <= Date.now()) throw new TRPCError({ code: 'BAD_REQUEST', message: 'Past shifts cannot be swapped' });
      const existing = db.query("SELECT id FROM swaps WHERE shift_id = ? AND status = 'pending'").get(input.shiftId);
      if (existing) throw new TRPCError({ code: 'CONFLICT', message: 'This shift already has a pending swap' });
      const rota = getRota(shift.month)!;
      const members = users().filter(u => u.role === 'engineer');
      const { sets } = await holidaysFor(members, shift.month);
      try { previewHandover(input.shiftId, input.toMemberId, rota.shifts, members, sets); }
      catch (e) { throw new TRPCError({ code: 'BAD_REQUEST', message: errorMessage(e) }); }
      const id = crypto.randomUUID();
      db.query("INSERT INTO swaps VALUES (?, ?, ?, ?, 'pending', ?, NULL)").run(id, input.shiftId, ctx.user.id, input.toMemberId, new Date().toISOString());
      return { id, status: 'pending' as const };
    }),
    list: protectedProcedure.query(({ ctx }) => {
      const rows = db.query('SELECT * FROM swaps ORDER BY created_at DESC').all() as Record<string, string>[];
      return rows.filter(r => ctx.user.role === 'lead' || r.from_user_id === ctx.user.id || r.to_user_id === ctx.user.id).map(r => ({ id: r.id, shiftId: r.shift_id, fromUserId: r.from_user_id, toUserId: r.to_user_id, status: r.status, createdAt: r.created_at }));
    }),
    respond: protectedProcedure.input(z.object({ id: z.string().uuid(), accept: z.boolean() })).mutation(async ({ ctx, input }) => {
      const row = db.query('SELECT * FROM swaps WHERE id = ?').get(input.id) as { id: string; shift_id: string; from_user_id: string; to_user_id: string; status: string } | null;
      if (!row) throw new TRPCError({ code: 'NOT_FOUND' });
      if (row.to_user_id !== ctx.user.id) throw new TRPCError({ code: 'FORBIDDEN' });
      if (row.status !== 'pending') throw new TRPCError({ code: 'CONFLICT', message: 'Already resolved' });
      let eligibility: Awaited<ReturnType<typeof holidaysFor>> | null = null;
      let swapMonth = '';
      if (input.accept) {
        const { month } = requireShift(row.shift_id);
        swapMonth = month;
        const rota = getRota(month)!;
        const members = users().filter(u => u.role === 'engineer');
        eligibility = await holidaysFor(members, month);
        try { previewHandover(row.shift_id, row.to_user_id, rota.shifts, members, eligibility.sets); }
        catch (e) { throw new TRPCError({ code: 'BAD_REQUEST', message: errorMessage(e) }); }
      }
      db.transaction(() => {
        const current = db.query('SELECT status FROM swaps WHERE id = ?').get(input.id) as { status: string };
        const shift = db.query('SELECT member_id FROM shifts WHERE id = ?').get(row.shift_id) as { member_id: string };
        if (current.status !== 'pending' || shift.member_id !== row.from_user_id) throw new Error('Swap changed; refresh and retry');
        if (input.accept && eligibility) previewHandover(row.shift_id, row.to_user_id, getRota(swapMonth)!.shifts, users().filter(u => u.role === 'engineer'), eligibility.sets);
        if (input.accept) db.query('UPDATE shifts SET member_id = ?, reason = ? WHERE id = ?').run(row.to_user_id, `Accepted handover from ${getUser(row.from_user_id)?.name} to ${ctx.user.name}.`, row.shift_id);
        db.query('UPDATE swaps SET status = ?, resolved_at = ? WHERE id = ?').run(input.accept ? 'accepted' : 'declined', new Date().toISOString(), input.id);
      })();
      return { status: input.accept ? 'accepted' as const : 'declined' as const };
    })
  })
});
export type AppRouter = typeof appRouter;
