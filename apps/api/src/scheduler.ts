import { DateTime } from 'luxon';

export type Member = {
  id: string;
  name: string;
  timezone: string;
  country: string;
  manualHolidays: string[];
};
export type Coverage = {
  month: string;
  timezone: string;
  startHour: number;
  endHour: number;
  shiftHours: number;
};
export type Shift = {
  id: string;
  startsAt: string;
  endsAt: string;
  memberId: string | null;
  reason: string;
};
export type Holiday = {
  date: string;
  name: string;
  global: boolean;
  counties?: string[] | null;
  types?: string[] | null;
};

export function validZone(zone: string) {
  return DateTime.now().setZone(zone).isValid;
}
export function localDay(iso: string, zone: string) {
  return DateTime.fromISO(iso, { zone: 'utc' }).setZone(zone).toISODate()!;
}
export function isWeekend(iso: string, zone: string) {
  return DateTime.fromISO(iso, { zone: 'utc' }).setZone(zone).weekday >= 6;
}
export function isNight(startsAt: string, zone: string, endsAt?: string) {
  let at = DateTime.fromISO(startsAt, { zone: 'utc' });
  const end = endsAt
    ? DateTime.fromISO(endsAt, { zone: 'utc' })
    : at.plus({ hours: 1 });
  while (at < end) {
    const hour = at.setZone(zone).hour;
    if (hour < 7 || hour >= 22) return true;
    at = at.plus({ hours: 1 });
  }
  return false;
}
export function holidaySet(member: Member, apiHolidays: Holiday[]) {
  return new Set([
    ...member.manualHolidays,
    ...apiHolidays
      .filter((h) => h.global && (!h.types || h.types.includes('Public')))
      .map((h) => h.date),
  ]);
}
export function slotsForMonth(
  c: Coverage,
): Omit<Shift, 'memberId' | 'reason'>[] {
  const first = DateTime.fromISO(`${c.month}-01`, { zone: c.timezone });
  if (
    !first.isValid ||
    first.toFormat('yyyy-MM') !== c.month ||
    !validZone(c.timezone)
  )
    throw new Error('Invalid month or coverage timezone');
  if (
    c.startHour < 0 ||
    c.startHour > 23 ||
    c.endHour < 0 ||
    c.endHour > 24 ||
    c.shiftHours < 1 ||
    c.shiftHours > 12 ||
    c.startHour === c.endHour
  )
    throw new Error('Invalid coverage hours');
  const slots: Omit<Shift, 'memberId' | 'reason'>[] = [];
  for (
    let day = first;
    day.month === first.month;
    day = day.plus({ days: 1 })
  ) {
    const start = day.set({ hour: c.startHour, minute: 0 });
    const end = day
      .set({ hour: c.endHour % 24, minute: 0 })
      .plus({ days: c.endHour === 24 || c.endHour <= c.startHour ? 1 : 0 });
    for (let at = start; at < end; at = at.plus({ hours: c.shiftHours })) {
      const until =
        at.plus({ hours: c.shiftHours }) < end
          ? at.plus({ hours: c.shiftHours })
          : end;
      slots.push({
        id: crypto.randomUUID(),
        startsAt: at.toUTC().toISO()!,
        endsAt: until.toUTC().toISO()!,
      });
    }
  }
  return slots;
}

export function canTake(
  shift: Pick<Shift, 'startsAt' | 'endsAt'>,
  member: Member,
  assigned: Shift[],
  holidays: Set<string>,
) {
  const start = DateTime.fromISO(shift.startsAt, { zone: 'utc' });
  const end = DateTime.fromISO(shift.endsAt, { zone: 'utc' });
  const localStart = start.setZone(member.timezone);
  const localEnd = end.minus({ milliseconds: 1 }).setZone(member.timezone);
  if (
    holidays.has(localStart.toISODate()!) ||
    holidays.has(localEnd.toISODate()!)
  )
    return false;
  // The owner needs at least 11 hours between shifts and at most one shift per local day.
  return assigned
    .filter((s) => s.memberId === member.id)
    .every((s) => {
      if (localDay(s.startsAt, member.timezone) === localStart.toISODate())
        return false;
      const a = DateTime.fromISO(s.startsAt, { zone: 'utc' });
      const b = DateTime.fromISO(s.endsAt, { zone: 'utc' });
      return (
        start.diff(b, 'hours').hours >= 11 || a.diff(end, 'hours').hours >= 11
      );
    });
}

export function loads(shifts: Shift[], members: Member[]) {
  return members.map((member) => {
    const own = shifts.filter((s) => s.memberId === member.id);
    const weekendShifts = own.filter((s) =>
      isWeekend(s.startsAt, member.timezone),
    ).length;
    const nightShifts = own.filter((s) =>
      isNight(s.startsAt, member.timezone, s.endsAt),
    ).length;
    return {
      memberId: member.id,
      name: member.name,
      shifts: own.length,
      weekendShifts,
      nightShifts,
      weightedLoad: own.length + weekendShifts * 0.5 + nightShifts * 0.5,
    };
  });
}

export function generate(
  c: Coverage,
  members: Member[],
  holidays: Map<string, Set<string>>,
) {
  const shifts: Shift[] = [];
  for (const slot of slotsForMonth(c)) {
    const candidates = members
      .filter((m) => canTake(slot, m, shifts, holidays.get(m.id) ?? new Set()))
      .map((m) => {
        const load = loads(shifts, members).find((x) => x.memberId === m.id)!;
        const local = DateTime.fromISO(slot.startsAt, { zone: 'utc' }).setZone(
          m.timezone,
        );
        const night = isNight(slot.startsAt, m.timezone, slot.endsAt);
        const weekend = isWeekend(slot.startsAt, m.timezone);
        // An early/late slot is possible but expensive; repeated load and weekends cost more.
        const hourPenalty = night
          ? 8
          : local.hour < 9 || local.hour >= 18
            ? 1.5
            : 0;
        const score =
          load.weightedLoad * 3 +
          load.weekendShifts * (weekend ? 3 : 0) +
          hourPenalty;
        return { m, load, local, night, weekend, score };
      });
    const ranked = (
      candidates.some((c) => !c.night)
        ? candidates.filter((c) => !c.night)
        : candidates
    ).sort(
      (a, b) =>
        a.score - b.score ||
        a.load.shifts - b.load.shifts ||
        a.m.id.localeCompare(b.m.id),
    );
    const winner = ranked[0];
    shifts.push({
      ...slot,
      memberId: winner?.m.id ?? null,
      reason: winner
        ? `Lowest eligible score (${winner.score.toFixed(1)}). Prior load ${winner.load.shifts} shifts, ${winner.load.weekendShifts} weekends; local start ${winner.local.toFormat('ccc HH:mm')}${winner.night ? ' (night)' : ''}.`
        : 'Unfilled: no member satisfies holiday and 11-hour rest rules.',
    });
  }
  return shifts;
}

export function previewHandover(
  shiftId: string,
  toMemberId: string,
  shifts: Shift[],
  members: Member[],
  holidays: Map<string, Set<string>>,
) {
  const shift = shifts.find((s) => s.id === shiftId);
  const member = members.find((m) => m.id === toMemberId);
  if (!shift || !shift.memberId || !member || shift.memberId === toMemberId)
    throw new Error('Choose a filled shift and a different engineer');
  if (
    !canTake(
      shift,
      member,
      shifts.filter((s) => s.id !== shiftId),
      holidays.get(member.id) ?? new Set(),
    )
  )
    throw new Error('Recipient is unavailable due to a holiday or rest rule');
  const after = shifts.map((s) =>
    s.id === shiftId ? { ...s, memberId: toMemberId } : s,
  );
  return {
    before: loads(shifts, members),
    after: loads(after, members),
    coverage: {
      before: shifts.filter((s) => !s.memberId).length,
      after: after.filter((s) => !s.memberId).length,
    },
  };
}
