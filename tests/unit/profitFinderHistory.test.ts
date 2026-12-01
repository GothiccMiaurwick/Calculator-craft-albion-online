import assert from 'node:assert/strict';
import test from 'node:test';
import {
  HISTORY_PRIORITY_COUNT,
  compareVerifiedRowsFirst,
  historyReferencePresentation,
  historyResponseStatus,
  historyVerificationKey,
  isVerifiedFinderRow,
  soldDayPresentation,
  sortHistoryCandidates,
} from '../../src/lib/profitFinderHistory';
import type { FinderRowValues } from '../../src/lib/profitFinderCalculation';

function row(overrides: Partial<FinderRowValues> = {}) {
  return {
    market: 'royal', salePrice: 100, saleCity: 'Fort Sterling', saleUpdatedAt: '', materialCost: 50,
    materialUpdatedAt: '', profit: 50, margin: 100, focusCost: 0, soldPerDay: 2, soldDays: 7,
    complete: true, missingMaterials: [], partialQuality: false, profitable: true,
    quoteFreshness: 'fresh', ...overrides,
  } as FinderRowValues;
}

test('solo verifica filas completas, con historial y ventas suficientes y sin anomalía', () => {
  assert.equal(isVerifiedFinderRow(row()), true);
  assert.equal(isVerifiedFinderRow(row({ complete: false })), false);
  assert.equal(isVerifiedFinderRow(row({ soldPerDay: null })), false);
  assert.equal(isVerifiedFinderRow(row({ soldPerDay: 0.5 })), false);
  assert.equal(isVerifiedFinderRow(row({ priceWarning: { kind: 'atypical', quotePrice: 100, referencePrice: 1, ratio: 100, reference: 'history', city: 'Fort Sterling', quality: 1 } })), false);
});

test('orden por beneficio prioriza filas verificadas aunque la fila pendiente gane más', () => {
  const verified = row({ profit: 100 });
  const unverified = row({ profit: 10_000, soldPerDay: null });
  assert.ok(compareVerifiedRowsFirst(verified, unverified) < 0);
  assert.ok(compareVerifiedRowsFirst(unverified, verified) > 0);
});

test('historial pendiente muestra Verificando y no Sin referencia', () => {
  assert.equal(historyReferencePresentation('pending', 'unreferenced'), 'verifying');
  assert.equal(soldDayPresentation(null, 'pending'), 'verifying');
});

test('una respuesta válida vacía verifica la consulta y deja Sin referencia', () => {
  const status = historyResponseStatus(true);
  assert.equal(status, 'verified');
  assert.equal(historyReferencePresentation(status, 'unreferenced'), 'unreferenced');
  assert.equal(soldDayPresentation(null, status), 'empty');
});

test('una consulta fallida se mantiene pendiente, no se da por verificada', () => {
  assert.equal(historyResponseStatus(false), 'pending');
});

test('una fila con ventas conocidas muestra el valor aunque el estado anterior fuera pendiente', () => {
  assert.equal(soldDayPresentation(4.5, 'pending'), 'value');
});

test('las solicitudes de historial se priorizan por beneficio y el límite inicial es 200', () => {
  const candidates = Array.from({ length: 203 }, (_, index) => ({ itemId: `T4_ITEM_${index}`, city: 'Fort Sterling', profit: index }));
  const sorted = sortHistoryCandidates(candidates);
  assert.equal(HISTORY_PRIORITY_COUNT, 200);
  assert.equal(sorted[0].profit, 202);
  assert.equal(sorted[HISTORY_PRIORITY_COUNT - 1].profit, 3);
  assert.equal(historyVerificationKey('west', 'T4_MAIN_SWORD', 'Fort Sterling', 1, 7), 'west::T4_MAIN_SWORD::Fort Sterling::1::7');
});
