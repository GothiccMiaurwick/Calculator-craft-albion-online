import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { GET as getPrices } from '../../src/app/api/proxy/prices/route';
import { GET as getHistory } from '../../src/app/api/proxy/history/route';
import { CATEGORIES } from '../../src/lib/items';
import { getFallbackRecipe } from '../../src/lib/fallbacks';
import { validateMarketProxyParams } from '../../src/lib/marketProxyValidation';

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
  assert.equal(validateMarketProxyParams(new URLSearchParams('ids=T8_MAIN_AXE%40-1'), ['ids']), 'Invalid item id.');
  assert.equal(validateMarketProxyParams(new URLSearchParams(`ids=T8_${'A'.repeat(96)}`), ['ids']), 'Invalid item id.');
  assert.equal(validateMarketProxyParams(new URLSearchParams('ids=T8_2H_DUALAXE_KEEPER%402'), ['ids']), null);
  assert.equal(validateMarketProxyParams(new URLSearchParams('ids=T4_METALBAR_LEVEL1%401'), ['ids']), null);
});

test('el validador acepta IDs de los ítems y materiales reales del catálogo', () => {
  const ids = new Set<string>();
  for (const category of CATEGORIES) {
    for (const subcategory of category.subcategories) {
      for (const treeItem of subcategory.items) {
        for (const enchants of Object.values(treeItem.tiers)) {
          for (const item of Object.values(enchants)) {
            ids.add(item.id);
            for (const material of getFallbackRecipe(item.id)) ids.add(material.id);
          }
        }
      }
    }
  }
  const invalid = [...ids].filter((id) => validateMarketProxyParams(new URLSearchParams(`ids=${encodeURIComponent(id)}`), ['ids']) !== null);
  assert.deepEqual(invalid, []);
});
