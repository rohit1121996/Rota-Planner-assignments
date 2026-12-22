import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

process.env.DATABASE_PATH = join(tmpdir(), `rota-swap-decisions-${crypto.randomUUID()}.sqlite`);

test('recipient decisions and reasoned lead overrides keep an audit trail', async () => {
  const { initDb, addUser, saveRota, getRota } = await import('../src/db');
  const { db } = await import('../src/database');
  const { appRouter } = await import('../src/router');
  await initDb();

  const user = (name: string, role: 'lead' | 'engineer') => ({
    id: crypto.randomUUID(), name, email: `${name.toLowerCase()}@example.test`,
    passwordHash: 'test-only', role, timezone: 'UTC', country: 'US',
    manualHolidays: [], active: true,
  });
  const lead = user('Lead', 'lead');
  const sender = user('Sender', 'engineer');
  const recipient = user('Recipient', 'engineer');
  const outsider = user('Outsider', 'engineer');
  for (const person of [lead, sender, recipient, outsider]) await addUser(person);

  const future = new Date();
  future.setUTCMonth(future.getUTCMonth() + 3, 5);
  const month = future.toISOString().slice(0, 7);
  const year = Number(month.slice(0, 4));
  for (const y of [year - 1, year, year + 1])
    await db.query('INSERT INTO holiday_cache VALUES (?, ?, ?, ?)').run('US', y, '[]', Date.now());
  const makeShift = (day: number) => ({
    id: crypto.randomUUID(),
    startsAt: `${month}-${String(day).padStart(2, '0')}T08:00:00.000Z`,
    endsAt: `${month}-${String(day).padStart(2, '0')}T16:00:00.000Z`,
    memberId: sender.id,
    reason: 'Seeded test shift',
  });
  const first = makeShift(5);
  const second = makeShift(6);
  const third = makeShift(7);
  await saveRota({ month, timezone: 'UTC', startHour: 8, endHour: 16, shiftHours: 8 }, [first, second, third]);

  const asLead = appRouter.createCaller({ user: lead });
  const asSender = appRouter.createCaller({ user: sender });
  const asRecipient = appRouter.createCaller({ user: recipient });
  const asOutsider = appRouter.createCaller({ user: outsider });

  const declined = await asSender.swaps.request({ shiftId: first.id, toMemberId: recipient.id });
  await expect(asOutsider.swaps.respond({ id: declined.id, accept: true })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  await expect(asRecipient.swaps.leadOverride({ id: declined.id, accept: true, reason: 'Not authorized' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  await asLead.swaps.leadOverride({ id: declined.id, accept: false, reason: 'Incident cover changed' });
  const declinedRow = (await asLead.swaps.list()).find((swap) => swap.id === declined.id)!;
  expect(declinedRow.status).toBe('declined');
  expect(declinedRow.resolutionMode).toBe('lead');
  expect(declinedRow.resolutionActorName).toBe('Lead');
  expect(declinedRow.resolutionReason).toBe('Incident cover changed');
  expect((await getRota(month))!.shifts[0].memberId).toBe(sender.id);

  const peer = await asSender.swaps.request({ shiftId: first.id, toMemberId: recipient.id });
  await asRecipient.swaps.respond({ id: peer.id, accept: true });
  const peerRow = (await asLead.swaps.list()).find((swap) => swap.id === peer.id)!;
  expect(peerRow.status).toBe('accepted');
  expect(peerRow.resolutionMode).toBe('peer');
  expect(peerRow.resolutionActorId).toBe(recipient.id);
  expect((await getRota(month))!.shifts[0].memberId).toBe(recipient.id);
  await expect(asLead.swaps.leadOverride({ id: peer.id, accept: false, reason: 'Too late to override' })).rejects.toMatchObject({ code: 'CONFLICT' });

  const override = await asSender.swaps.request({ shiftId: second.id, toMemberId: recipient.id });
  await asLead.swaps.leadOverride({ id: override.id, accept: true, reason: 'Emergency continuity' });
  const overrideRow = (await asLead.swaps.list()).find((swap) => swap.id === override.id)!;
  expect(overrideRow.status).toBe('accepted');
  expect(overrideRow.resolutionReason).toBe('Emergency continuity');
  expect((await getRota(month))!.shifts[1].memberId).toBe(recipient.id);

  const unsafe = await asSender.swaps.request({ shiftId: third.id, toMemberId: recipient.id });
  await db.query('UPDATE users SET manual_holidays = ? WHERE id = ?')
    .run(JSON.stringify([`${month}-07`]), recipient.id);
  await expect(asLead.swaps.leadOverride({ id: unsafe.id, accept: true, reason: 'Try unsafe assignment' }))
    .rejects.toMatchObject({ code: 'BAD_REQUEST' });
  expect((await asLead.swaps.list()).find((swap) => swap.id === unsafe.id)?.status).toBe('pending');
  expect((await getRota(month))!.shifts[2].memberId).toBe(sender.id);
});
