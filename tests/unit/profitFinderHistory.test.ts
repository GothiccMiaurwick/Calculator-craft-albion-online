import assert from 'node:assert/strict';
import test from 'node:test';
import {
  HISTORY_PRIORITY_COUNT,
  calculateDailyPotential,
  compareVerifiedRowsFirst,
  hasFewSalesDays,
  historyReferencePresentation,
  historyResponseStatus,
  historyVerificationKey,
  isVerifiedFinderRow,
  soldDayPresentation,
  sortHistoryCandidates,
  verificationProgressText,
} from '../../src/lib/profitFinderHistory';
import type { FinderRowValues } from '../../src/lib/profitFinderCalculation';
import { formatNumber } from '../../src/lib/numberFormat';
import { calculateHistorySalesWindow, calculateUnitsLast7Days } from '../../src/lib/api';

function row(overrides: Partial<FinderRowValues> = {}) {
  return {
    market: 'royal', salePrice: 100, saleCity: 'Fort Sterling', saleUpdatedAt: '', materialCost: 50,
    materialUpdatedAt: '', profit: 50, margin: 100, focusCost: 0, soldPerDay: 2, soldDays: 7, soldDaysWithSales: 3, soldTotalUnits: 14, soldUnitsInWindow: 14, salesWindowDays: 7,
    complete: true, missingMaterials: [], partialQuality: false, profitable: true,
    quoteFreshness: 'fresh', ...overrides,
  } as FinderRowValues;
}

test('solo verifica filas completas, con historial y ventas suficientes y sin anomalía', () => {
  assert.equal(isVerifiedFinderRow(row()), true);
  assert.equal(isVerifiedFinderRow(row({ soldDaysWithSales: 3 })), true);
  assert.equal(isVerifiedFinderRow(row({ soldDaysWithSales: 2 })), false);
  assert.equal(hasFewSalesDays(row({ soldDaysWithSales: 2 })), true);
  assert.equal(hasFewSalesDays(row({ soldDaysWithSales: 3 })), false);
  assert.equal(isVerifiedFinderRow(row({ complete: false })), false);
  assert.equal(isVerifiedFinderRow(row({ soldPerDay: null })), false);
  assert.equal(isVerifiedFinderRow(row({ soldPerDay: 0.5 })), false);
  assert.equal(isVerifiedFinderRow(row({ priceWarning: { kind: 'atypical', quotePrice: 100, referencePrice: 1, ratio: 100, reference: 'history', city: 'Fort Sterling', quality: 1 } })), false);
});

test('potencial diario usa unidades de siete días entre siete y limita a diez por día', () => {
  assert.equal(calculateDailyPotential(2_000, 14), 4_000);
  assert.equal(calculateDailyPotential(2_000, 84), 20_000);
  assert.equal(calculateDailyPotential(2_000, null), null);
  assert.equal(calculateDailyPotential(100_000, 3.44083667 * 7), 344_084);
  assert.equal(calculateDailyPotential(-0.5, 7), -1);
  assert.equal(formatNumber(calculateDailyPotential(100_000, 3.44083667 * 7)!), '344,084');
  assert.equal(calculateDailyPotential(2_000, 28, 14), 4_000);
});

test('Sold / day y potencial derivan del mismo total y ventana elegida', () => {
  const window = calculateHistorySalesWindow([{
    item_id: 'T4_MAIN_SWORD', location: 'Bridgewatch', quality: 1,
    data: [3, 0, 9, 4, 0, 8, 6].map((item_count, index) => ({ timestamp: `2025-05-${String(index + 1).padStart(2, '0')}T00:00:00Z`, avg_price: 10, item_count })),
  }], 'Bridgewatch', 1, 7)!;
  const perSalesDay = window.totalUnits / window.daysWithSales;
  assert.equal(calculateDailyPotential(700, window.totalUnits, 7), Math.round(700 * (window.totalUnits / 7)));
  assert.equal(window.totalUnits / 7, perSalesDay * window.daysWithSales / 7);
});

test('el potencial de 7 días cuenta como cero los días sin reporte', () => {
  const now = Date.parse('2025-05-08T12:00:00.000Z');
  const totalUnits = calculateUnitsLast7Days([{
    item_id: 'T4_MAIN_SWORD', location: 'Fort Sterling', quality: 1,
    data: [
      { timestamp: '2025-05-08T00:00:00Z', avg_price: 10, item_count: 2 },
      { timestamp: '2025-05-04T00:00:00Z', avg_price: 10, item_count: 5 },
      { timestamp: '2025-05-01T00:00:00Z', avg_price: 10, item_count: 100 },
    ],
  }], 'Fort Sterling', 1, now);
  assert.equal(totalUnits, 7);
  assert.equal(calculateDailyPotential(1_000, totalUnits), 1_000);
});

test('el potencial ignora otra ciudad y calidad y no estima sin puntos válidos', () => {
  const now = Date.parse('2025-05-08T12:00:00.000Z');
  const history = [
    { item_id: 'T4_MAIN_SWORD', location: 'Fort Sterling', quality: 1, data: [{ timestamp: '2025-05-08T00:00:00Z', avg_price: 10, item_count: 7 }] },
    { item_id: 'T4_MAIN_SWORD', location: 'Lymhurst', quality: 1, data: [{ timestamp: '2025-05-08T00:00:00Z', avg_price: 10, item_count: 70 }] },
    { item_id: 'T4_MAIN_SWORD', location: 'Fort Sterling', quality: 2, data: [{ timestamp: '2025-05-08T00:00:00Z', avg_price: 10, item_count: 700 }] },
  ];
  assert.equal(calculateUnitsLast7Days(history, 'Fort Sterling', 1, now), 7);
  assert.equal(calculateUnitsLast7Days([], 'Fort Sterling', 1, now), null);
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

test('el estado vacío comunica el avance de candidatos verificados', () => {
  assert.equal(verificationProgressText(7, 19), 'Verificando 7 de 19 candidatos...');
  assert.equal(verificationProgressText(2, 4, 'en'), 'Verifying 2 of 4 candidates...');
});

test('una respuesta válida vacía verifica la consulta y deja Sin referencia', () => {
  const status = historyResponseStatus(true);
  assert.equal(status, 'verified');
  assert.equal(historyReferencePresentation(status, 'unreferenced'), 'unreferenced');
  assert.equal(soldDayPresentation(null, status), 'empty');
});

test('una consulta fallida queda distinguida del historial pendiente', () => {
  assert.equal(historyResponseStatus(false), 'failed');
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
