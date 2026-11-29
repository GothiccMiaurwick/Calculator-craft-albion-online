import assert from 'node:assert/strict';
import test from 'node:test';
import { formatNumber } from '../../src/lib/numberFormat';

test('usa coma para miles y punto para decimales en toda la interfaz', () => {
  assert.equal(formatNumber(4062), '4,062');
  assert.equal(formatNumber(96.3, { minimumFractionDigits: 1, maximumFractionDigits: 1 }), '96.3');
  assert.equal(formatNumber(1234567.89, { maximumFractionDigits: 2 }), '1,234,567.89');
});

test('devuelve un guion para valores no finitos', () => {
  assert.equal(formatNumber(Number.NaN), '—');
  assert.equal(formatNumber(Number.POSITIVE_INFINITY), '—');
});
