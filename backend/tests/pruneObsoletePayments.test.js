import test from 'node:test';
import assert from 'node:assert/strict';
import { canSafelyRemoveObsoletePayment } from '../src/services/rentReceipt.service.js';

test('obsolete unpaid month outside window can be removed', () => {
  const allowed = new Set(['2026-07', '2026-08']);
  assert.equal(
    canSafelyRemoveObsoletePayment(
      { id: '1', month: '2026-06', amountPaid: 0 },
      allowed,
    ),
    true,
  );
});

test('month still in lease window is kept', () => {
  const allowed = new Set(['2026-07', '2026-08']);
  assert.equal(
    canSafelyRemoveObsoletePayment(
      { id: '1', month: '2026-07', amountPaid: 0 },
      allowed,
    ),
    false,
  );
});

test('paid obsolete month is never removed', () => {
  const allowed = new Set(['2026-07']);
  assert.equal(
    canSafelyRemoveObsoletePayment(
      { id: '1', month: '2026-06', amountPaid: 40000 },
      allowed,
    ),
    false,
  );
});

test('row with receipt number is never removed', () => {
  const allowed = new Set(['2026-07']);
  assert.equal(
    canSafelyRemoveObsoletePayment(
      { id: '1', month: '2026-06', amountPaid: 0, receiptNumber: 'RCP-1' },
      allowed,
    ),
    false,
  );
});
