import { AppError } from './AppError.js';
import { formatDateOnly, parseDateOnly } from './dateOnly.js';

export const DEFAULT_LEASE_TERM_YEARS = 10;
export const MAX_GRACE_PERIOD_MONTHS = 12;

export function normalizeGracePeriodMonths(value) {
  if (value === undefined || value === null || value === '') return 0;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > MAX_GRACE_PERIOD_MONTHS) {
    throw new AppError(`Grace period must be between 0 and ${MAX_GRACE_PERIOD_MONTHS} months`, 400);
  }
  return n;
}

export function normalizeLeaseTermYears(value) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 99) {
    throw new AppError('Lease term must be between 1 and 99 years', 400);
  }
  return n;
}

/** Last day of a lease that runs `years` from `start` (2025-01-01 + 10 → 2034-12-31). */
export function leaseEndForTerm(start, years) {
  const ymd = formatDateOnly(start);
  const n = Number(years);
  if (!ymd || !(n > 0)) return null;
  const [y, m, d] = ymd.split('-').map(Number);
  const end = new Date(Date.UTC(y + n, m - 1, d, 12));
  end.setUTCDate(end.getUTCDate() - 1);
  return end.toISOString().slice(0, 10);
}

export function saleLeaseFields(body, existing = {}) {
  const data = {};
  if (body.leaseStart !== undefined) {
    if (body.leaseStart === null || body.leaseStart === '') {
      data.leaseStart = null;
      data.leaseTermYears = null;
    } else {
      const parsed = parseDateOnly(body.leaseStart);
      if (!parsed) throw new AppError('leaseStart must be a valid date (YYYY-MM-DD)', 400);
      data.leaseStart = parsed;
      data.leaseTermYears =
        normalizeLeaseTermYears(body.leaseTermYears) ||
        existing.leaseTermYears ||
        DEFAULT_LEASE_TERM_YEARS;
    }
  } else if (body.leaseTermYears !== undefined && existing.leaseStart) {
    data.leaseTermYears = normalizeLeaseTermYears(body.leaseTermYears) || DEFAULT_LEASE_TERM_YEARS;
  }
  if (body.gracePeriodMonths !== undefined) {
    data.gracePeriodMonths = normalizeGracePeriodMonths(body.gracePeriodMonths);
  }
  return data;
}

export function serializeSaleLease(sale) {
  const leaseStart = sale.leaseStart ? formatDateOnly(sale.leaseStart) : null;
  const leaseTermYears = leaseStart ? sale.leaseTermYears || DEFAULT_LEASE_TERM_YEARS : null;
  return {
    leaseStart,
    leaseTermYears,
    leaseEnd: leaseStart ? leaseEndForTerm(leaseStart, leaseTermYears) : null,
    gracePeriodMonths: Number(sale.gracePeriodMonths || 0),
  };
}
