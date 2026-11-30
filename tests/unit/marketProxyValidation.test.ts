import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { GET as getPrices } from '../../src/app/api/proxy/prices/route';
import { GET as getHistory } from '../../src/app/api/proxy/history/route';

const routeCases = [
  ['prices', getPrices],
  ['history', getHistory],
] as const;

for (const [routeName, handler] of routeCases) {
  test(`${routeName} proxy rechaza IDs con formato inválido`, async () => {
    const response = await handler(new NextRequest(`http://localhost/api/proxy/${routeName}?ids=T8_NOT-VALID`));
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'Invalid item id.' });
  });

  test(`${routeName} proxy rechaza más de 80 IDs`, async () => {
    const ids = Array.from({ length: 81 }, (_, index) => `T8_MAIN_AXE@${index % 4 + 1}`).join(',');
    const response = await handler(new NextRequest(`http://localhost/api/proxy/${routeName}?ids=${ids}`));
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'Too many ids (maximum 80).' });
  });

  test(`${routeName} proxy rechaza parámetros adicionales`, async () => {
    const response = await handler(new NextRequest(`http://localhost/api/proxy/${routeName}?ids=T8_MAIN_AXE&unexpected=1`));
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'Unknown parameter: unexpected' });
  });
}

test('el validador limita la longitud del ID y reconoce variantes válidas del catálogo', async () => {
  const { validateMarketProxyParams } = await import('../../src/lib/marketProxyValidation');
  assert.equal(validateMarketProxyParams(new URLSearchParams('ids=T8_MAIN_AXE%40-1'), ['ids']), 'Invalid item id.');
  assert.equal(validateMarketProxyParams(new URLSearchParams(`ids=T8_${'A'.repeat(96)}`), ['ids']), 'Invalid item id.');
  assert.equal(validateMarketProxyParams(new URLSearchParams('ids=T8_2H_DUALAXE_KEEPER%402'), ['ids']), null);
  assert.equal(validateMarketProxyParams(new URLSearchParams('ids=T4_METALBAR_LEVEL1%401'), ['ids']), null);
});
