/** Date-only helpers aligned with backend/src/utils/dateOnly.js (Africa/Nairobi). */

export const LEASE_DATE_TZ = 'Africa/Nairobi';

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
 * Parse YYYY-MM-DD (or ISO) to a Date at noon UTC — same civil day in typical zones.
 * @param {unknown} input
 * @returns {Date|null}
 */
export function parseDateOnly(input) {
  if (input == null || input === '') return null;
  const ymd = formatDateOnly(input);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null;
  return new Date(`${ymd}T12:00:00.000Z`);
}

/** Day of month (1–31) from a lease commencement value. */
export function dayOfMonthOnly(input) {
  const ymd = formatDateOnly(input);
  if (!ymd) return 1;
  return Math.min(31, Math.max(1, Number(ymd.slice(8, 10)) || 1));
}

/** Month key YYYY-MM from a lease date. */
export function monthKeyOnly(input) {
  const ymd = formatDateOnly(input);
  return ymd ? ymd.slice(0, 7) : '';
}
