import assert from 'node:assert/strict';
import test from 'node:test';
import {
  HISTORY_PRIORITY_COUNT,
  historyReferencePresentation,
  historyResponseStatus,
  historyVerificationKey,
  soldDayPresentation,
  sortHistoryCandidates,
} from '../../src/lib/profitFinderHistory';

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
