import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatDateOnly,
  formatLongDateOnly,
  parseDateOnly,
} from '../src/utils/dateOnly.js';

test('parseDateOnly keeps calendar day at noon UTC', () => {
  const d = parseDateOnly('2025-03-15');
  assert.ok(d);
  assert.equal(d.toISOString(), '2025-03-15T12:00:00.000Z');
  assert.equal(formatDateOnly(d), '2025-03-15');
});

test('formatDateOnly does not shift UTC midnight March 1 in Nairobi', () => {
  assert.equal(formatDateOnly('2025-03-01T00:00:00.000Z'), '2025-03-01');
});

test('formatLongDateOnly matches entered commencement', () => {
  assert.equal(formatLongDateOnly('2025-03-15'), '15 Mar 2025');
  assert.equal(formatLongDateOnly(parseDateOnly('2025-03-15')), '15 Mar 2025');
});

test('round-trip form date string', () => {
  const entered = '2025-03-15';
  const stored = parseDateOnly(entered);
  assert.equal(formatDateOnly(stored), entered);
});
