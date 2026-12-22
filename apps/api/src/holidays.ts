import { db } from './database';
import type { Holiday, Member } from './scheduler';
import { holidaySet } from './scheduler';

export async function getCountryHolidays(
  country: string,
  year: number,
  force = false,
): Promise<{ holidays: Holiday[]; warning?: string }> {
  const cached = (await db
    .query(
      'SELECT data, fetched_at FROM holiday_cache WHERE country = ? AND year = ?',
    )
    .get(country, year)) as {
    data: string;
    fetched_at: number | string;
  } | null;
  if (!force && cached && Date.now() - Number(cached.fetched_at) < 7 * 86400_000)
    return { holidays: JSON.parse(cached.data) };
  let response: Response;
  try {
    response = await fetch(
      `https://date.nager.at/api/v3/PublicHolidays/${year}/${country}`,
      { signal: AbortSignal.timeout(8000) },
    );
  } catch {
    throw new Error(
      `Holiday service is unavailable for ${country}. Try again later.`,
    );
  }
  let holidays: Holiday[];
  if (response.status === 204 || response.status === 404) {
    // Nager.Date returns 204 for some countries, including India and the UAE.
    const fallback = await fetch(
      `https://openworkdays.com/api/v1/${country.toLowerCase()}/${year}.json`,
      { signal: AbortSignal.timeout(8000) },
    ).catch(() => null);
    if (!fallback || !fallback.ok)
      throw new Error(
        `No holiday calendar is available for ${country} in ${year}. Add a supported source before generating.`,
      );
    const body = (await fallback.json()) as {
      holidays?: { date: string; name: string }[];
    };
    if (!Array.isArray(body.holidays))
      throw new Error(`Invalid holiday calendar for ${country}`);
    holidays = body.holidays.map((h) => ({
      date: h.date,
      name: h.name,
      global: true,
      types: ['Public'],
    }));
  } else {
    if (!response.ok)
      throw new Error(
        `Holiday service returned ${response.status} for ${country}`,
      );
    holidays = (await response.json()) as Holiday[];
  }
  await db
    .query(
      'INSERT INTO holiday_cache VALUES (?, ?, ?, ?) ON CONFLICT(country, year) DO UPDATE SET data = excluded.data, fetched_at = excluded.fetched_at',
    )
    .run(country, year, JSON.stringify(holidays), Date.now());
  return { holidays };
}

export async function holidayCacheStatus() {
  const rows = (await db
    .query('SELECT country, year, fetched_at FROM holiday_cache ORDER BY country, year')
    .all()) as { country: string; year: number; fetched_at: number | string }[];
  return rows.map((row) => ({
    country: row.country,
    year: Number(row.year),
    fetchedAt: new Date(Number(row.fetched_at)).toISOString(),
  }));
}

export async function cachedHolidayDates(members: Member[], month: string) {
  const year = Number(month.slice(0, 4));
  const countries = [...new Set(members.map((member) => member.country))];
  const calendars = new Map<string, Holiday[]>();
  await Promise.all(countries.map(async (country) => {
    const row = (await db
      .query('SELECT data FROM holiday_cache WHERE country = ? AND year = ?')
      .get(country, year)) as { data: string } | null;
    calendars.set(country, row ? JSON.parse(row.data) as Holiday[] : []);
  }));
  return Object.fromEntries(members.map((member) => [
    member.id,
    [...holidaySet(member, calendars.get(member.country) ?? [])]
      .filter((date) => date.startsWith(month))
      .sort(),
  ]));
}

export async function refreshHolidayCache(members: Member[], month: string) {
  const year = Number(month.slice(0, 4));
  const monthNumber = Number(month.slice(5, 7));
  const years =
    monthNumber === 1 ? [year - 1, year] : monthNumber === 12 ? [year, year + 1] : [year];
  const countries = [...new Set(members.map((m) => m.country))];
  await Promise.all(
    countries.flatMap((country) =>
      years.map((y) => getCountryHolidays(country, y, true)),
    ),
  );
  return holidayCacheStatus();
}

export async function holidaysFor(members: Member[], month: string) {
  const year = Number(month.slice(0, 4));
  const monthNumber = Number(month.slice(5, 7));
  const years =
    monthNumber === 1
      ? [year - 1, year]
      : monthNumber === 12
        ? [year, year + 1]
        : [year];
  const countries = [...new Set(members.map((m) => m.country))];
  const results = await Promise.all(
    countries.flatMap((country) =>
      years.map(
        async (y) => [country, await getCountryHolidays(country, y)] as const,
      ),
    ),
  );
  const byCountry = new Map(
    countries.map((country) => [
      country,
      results
        .filter(([c]) => c === country)
        .flatMap(([, result]) => result.holidays),
    ]),
  );
  const warnings = results.flatMap(([, r]) => (r.warning ? [r.warning] : []));
  const sets = new Map(
    members.map((m) => [m.id, holidaySet(m, byCountry.get(m.country) ?? [])]),
  );
  return { sets, warnings };
}
