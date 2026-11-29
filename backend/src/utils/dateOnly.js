/**
 * Date-only helpers for lease commencement / lease end.
 * Calendar day is the source of truth; Africa/Nairobi is used when reading
 * stored timestamps so the same day is shown that staff entered.
 *
 * Storage uses noon UTC (`YYYY-MM-DDT12:00:00.000Z`) so the calendar day
 * does not shift across typical client timezones.
 */

export const LEASE_DATE_TZ = 'Africa/Nairobi';

function pad2(n) {
  return String(n).padStart(2, '0');
}

/**
 * @param {unknown} input
 * @returns {string} YYYY-MM-DD or ''
 */
export function formatDateOnly(input, timeZone = LEASE_DATE_TZ) {
  if (input == null || input === '') return '';
  const raw = String(input).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;

  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) {
    const m = raw.match(/^(\d{4}-\d{2}-\d{2})/);
    return m ? m[1] : '';
  }

  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const get = (t) => parts.find((p) => p.type === t)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/**
 * Parse a date-only value to a Date suitable for Prisma DateTime columns.
 * @param {unknown} input
 * @returns {Date|null}
 */
export function parseDateOnly(input) {
  if (input == null || input === '') return null;
  if (input instanceof Date && !Number.isNaN(input.getTime())) {
    const ymd = formatDateOnly(input);
    return ymd ? parseDateOnly(ymd) : null;
  }

  const raw = String(input).trim();
  const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) {
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return null;
    return parseDateOnly(formatDateOnly(d));
  }

  const y = Number(m[1]);
  const mo = Number(m[2]);
  const day = Number(m[3]);
  if (!y || mo < 1 || mo > 12 || day < 1 || day > 31) return null;

  // Noon UTC keeps the same civil date in zones from UTC-12 through UTC+12.
  return new Date(`${y}-${pad2(mo)}-${pad2(day)}T12:00:00.000Z`);
}

/**
 * Human-readable date in en-GB, using Nairobi calendar day for timestamps.
 * @param {unknown} input
 */
export function formatLongDateOnly(input, timeZone = LEASE_DATE_TZ) {
  const ymd = formatDateOnly(input, timeZone);
  if (!ymd) return '—';
  const [y, mo, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, mo - 1, d, 12, 0, 0));
  return dt.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}
