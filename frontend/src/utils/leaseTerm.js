import { formatDateOnly } from './dateOnly.js';

export const DEFAULT_LEASE_TERM_YEARS = 10;

export const GRACE_PERIOD_OPTIONS = Array.from({ length: 13 }, (_, n) => ({
  value: String(n),
  label: n === 0 ? 'None' : n === 12 ? '12 months (1 year)' : `${n} month${n === 1 ? '' : 's'}`,
}));

export const LEASE_TERM_OPTIONS = [1, 2, 3, 5, 10, 15, 20];

export function leaseEndForTerm(start, years) {
  const ymd = formatDateOnly(start);
  const n = Number(years);
  if (!ymd || !(n > 0)) return '';
  const [y, m, d] = ymd.split('-').map(Number);
  const end = new Date(Date.UTC(y + n, m - 1, d, 12));
  end.setUTCDate(end.getUTCDate() - 1);
  return end.toISOString().slice(0, 10);
}

export function inferLeaseTermYears(start, end) {
  if (!start || !end) return '';
  const target = formatDateOnly(end);
  const match = LEASE_TERM_OPTIONS.find((years) => leaseEndForTerm(start, years) === target);
  return match ? String(match) : '';
}

export function gracePeriodLabel(months) {
  const n = Number(months) || 0;
  if (!n) return '';
  return `${n} month${n === 1 ? '' : 's'} grace period`;
}
