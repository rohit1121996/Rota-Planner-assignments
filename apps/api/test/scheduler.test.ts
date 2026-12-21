import { expect, test } from 'bun:test';
import { canTake, generate, holidaySet, isNight, loads, previewHandover, slotsForMonth, type Member } from '../src/scheduler';

const members: Member[] = [
  { id: 'a', name: 'A', timezone: 'Asia/Kolkata', country: 'IN', manualHolidays: [] },
  { id: 'b', name: 'B', timezone: 'Europe/Berlin', country: 'DE', manualHolidays: [] },
  { id: 'c', name: 'C', timezone: 'America/New_York', country: 'US', manualHolidays: [] }
];
const coverage = { month: '2027-03', timezone: 'UTC', startHour: 8, endHour: 20, shiftHours: 6 };

test('creates every daily coverage slot and remains stable over daylight saving changes', () => {
  const slots = slotsForMonth(coverage);
  expect(slots).toHaveLength(62);
  expect(slots[0].startsAt).toBe('2027-03-01T08:00:00.000Z');
  expect(slots.at(-1)?.endsAt).toBe('2027-03-31T20:00:00.000Z');
  const toMidnight = slotsForMonth({ ...coverage, endHour: 24, shiftHours: 8 });
  expect(toMidnight[1].endsAt).toBe('2027-03-02T00:00:00.000Z');
});

test('excludes national and manually entered local holidays', () => {
  const holidays = holidaySet(members[0], [{ date: '2027-03-01', name: 'Holiday', global: true, types: ['Public'] }]);
  const shift = slotsForMonth(coverage)[0];
  expect(canTake(shift, members[0], [], holidays)).toBe(false);
  expect(canTake(shift, members[1], [], new Set())).toBe(true);
});

test('avoids night coverage when a day candidate exists and reports load', () => {
  const shifts = generate(coverage, members, new Map());
  expect(shifts).toHaveLength(62);
  for (const shift of shifts) {
    const eligibleDay = members.some(m => !isNight(shift.startsAt, m.timezone, shift.endsAt));
    if (eligibleDay && shift.memberId) {
      const member = members.find(m => m.id === shift.memberId)!;
      expect(isNight(shift.startsAt, member.timezone, shift.endsAt)).toBe(false);
    }
  }
  expect(loads(shifts, members).reduce((n, l) => n + l.shifts, 0)).toBe(shifts.filter(s => s.memberId).length);
});

test('swap preview preserves coverage and rejects a holiday conflict', () => {
  const shift = { id: 'shift', startsAt: '2027-03-01T08:00:00.000Z', endsAt: '2027-03-01T14:00:00.000Z', memberId: 'a', reason: '' };
  const result = previewHandover('shift', 'b', [shift], members, new Map());
  expect(result.coverage).toEqual({ before: 0, after: 0 });
  expect(result.after.find(x => x.memberId === 'b')?.shifts).toBe(1);
  expect(() => previewHandover('shift', 'b', [shift], members, new Map([['b', new Set(['2027-03-01'])]]))).toThrow();
});
