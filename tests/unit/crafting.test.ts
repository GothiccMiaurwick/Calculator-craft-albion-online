import assert from 'node:assert/strict';
import test from 'node:test';
import { aggregateMaterialPurchaseQuantities, calculateCrafting, getRequiredPurchaseQuantity } from '../../src/lib/calcEngine';
import { getFallbackRecipe } from '../../src/lib/fallbacks';
import { CATEGORIES, ENCHANTS, TIERS } from '../../src/lib/items';
import { calculateFlip } from '../../src/lib/flipping';
import { getConfiguredReturnRate } from '../../src/lib/returnRates';
import { formatPriceAge, getPriceFreshness, parseMarketTimestamp } from '../../src/lib/api';

test('matriz completa T4–T8 y encantamientos genera recetas válidas para todas las categorías', () => {
  const catalog = CATEGORIES.flatMap((category) => category.subcategories.flatMap((subcategory) => subcategory.items));
  assert.ok(catalog.length > 0, 'el catálogo debe tener objetos');

  for (const category of CATEGORIES) {
    const representative = category.subcategories.flatMap((subcategory) => subcategory.items)[0];
    assert.ok(representative, `${category.name} debe tener al menos un objeto`);
    for (const tier of TIERS) {
      for (const enchant of ENCHANTS) {
        const item = representative.tiers[tier]?.[enchant];
        assert.ok(item, `${representative.id} T${tier}.${enchant} existe`);
        const recipe = getFallbackRecipe(item.id);
        assert.ok(recipe.length > 0, `${item.id} debe tener materiales`);
        for (const material of recipe) {
          assert.ok(material.id.startsWith(`T${tier}_`), `${item.id}: material ${material.id} debe mantener tier`);
          assert.ok(Number.isFinite(material.quantity) && material.quantity > 0, `${item.id}: cantidad válida`);
          assert.ok(!material.id.includes('@0'), `${item.id}: no debe agregar @0`);
          if (!material.id.includes('ARTEFACT') && !material.id.includes('ALCHEMY_RARE') && !material.id.includes('SKILLBOOK')) {
            assert.equal(material.id.endsWith(`@${enchant}`), enchant > 0, `${item.id}: encantamiento de recurso coincide`);
          }
        }
      }
    }
  }
});

test('receta de patas de oso conserva recurso encantado y artefacto en T8.2', () => {
  const recipe = getFallbackRecipe('T8_2H_DUALAXE_KEEPER@2');
  assert.deepEqual(recipe.toSorted((a, b) => a.id.localeCompare(b.id)).map(({ id, quantity }) => [id, quantity]), [
    ['T8_ARTEFACT_2H_DUALAXE_KEEPER', 1],
    ['T8_METALBAR@2', 20],
    ['T8_PLANKS@2', 12],
  ]);
});

test('cantidad comprada respeta que el primer craft no recibe retorno y materiales no elegibles nunca retornan', () => {
  assert.equal(getRequiredPurchaseQuantity(8, 1, 37.6, true), 8);
  assert.equal(getRequiredPurchaseQuantity(8, 2, 37.6, true), 13);
  assert.equal(getRequiredPurchaseQuantity(8, 10, 37.6, true), 53);
  assert.equal(getRequiredPurchaseQuantity(1, 50, 100, false), 50);
});

test('cálculo financiero coincide con cantidades enteras del motor de compras', () => {
  const resources = [{ tier: 'T4.0', tela: 100, lingote: 100, tablas: 100, cuero: 100 }];
  const input = {
    materials: [
      { id: 'T4_METALBAR', quantity: 8 },
      { id: 'T4_ARTEFACT_MAIN_CARVINGSWORD', quantity: 1 },
    ],
    resources,
    artifactPrices: { T4_ARTEFACT_MAIN_CARVINGSWORD: 500 },
    salePrice: 10000,
    returnRate: 37.6,
    taxRate: 0,
  };

  const once = calculateCrafting({ ...input, itemQuantity: 1 });
  assert.equal(once.rawTotalCost, 1300);
  assert.equal(once.returnValue, 0, 'el primer craft requiere todos los materiales');
  assert.equal(once.inversion, 1300);

  const twice = calculateCrafting({ ...input, itemQuantity: 2 });
  const materialBought = getRequiredPurchaseQuantity(8, 2, 37.6, true);
  const expectedInvestment = materialBought * 100 + 2 * 500;
  assert.equal(twice.inversion, expectedInvestment);
  assert.equal(twice.returnValue, 2 * 1300 - expectedInvestment);
  assert.equal(twice.gananciaNeta, 2 * 10000 - expectedInvestment);
});

test('agregación del planner agrupa por material y tasa antes de redondear el retorno', () => {
  const combined = aggregateMaterialPurchaseQuantities([
    { id: 'T5_LEATHER', perCraftQuantity: 16, itemQuantity: 100, returnRate: 37.6, returnEligible: true },
    { id: 'T5_LEATHER', perCraftQuantity: 16, itemQuantity: 50, returnRate: 37.6, returnEligible: true },
  ]);
  assert.deepEqual(combined, [{ id: 'T5_LEATHER', quantity: 1510 }]);

  const repeated = aggregateMaterialPurchaseQuantities([1, 2, 3].map(() => ({
    id: 'T5_LEATHER', perCraftQuantity: 16, itemQuantity: 50, returnRate: 37.6, returnEligible: true,
  })));
  assert.deepEqual(repeated, [{ id: 'T5_LEATHER', quantity: 1516 }]);

  const separateRates = aggregateMaterialPurchaseQuantities([
    { id: 'T5_LEATHER', perCraftQuantity: 16, itemQuantity: 50, returnRate: 37.6, returnEligible: true },
    { id: 'T5_LEATHER', perCraftQuantity: 16, itemQuantity: 50, returnRate: 24.8, returnEligible: true },
  ]);
  assert.deepEqual(separateRates, [{ id: 'T5_LEATHER', quantity: 1112 }]);
  assert.deepEqual(aggregateMaterialPurchaseQuantities([
    { id: 'T8_ARTEFACT_2H_DUALAXE_KEEPER', perCraftQuantity: 1, itemQuantity: 100, returnRate: 50, returnEligible: false },
  ]), [{ id: 'T8_ARTEFACT_2H_DUALAXE_KEEPER', quantity: 100 }]);
});

test('valores extremos de crafting no producen cantidades o métricas negativas/no finitas', () => {
  for (const quantity of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    const bought = getRequiredPurchaseQuantity(8, quantity, 37.6, true);
    assert.ok(Number.isFinite(bought) && bought >= 0);
  }
  const result = calculateCrafting({
    materials: [{ id: 'T4_METALBAR', quantity: 8 }],
    resources: [{ tier: 'T4.0', tela: 0, lingote: 100, tablas: 0, cuero: 0 }],
    artifactPrices: {}, salePrice: 100, returnRate: 150, taxRate: 0, itemQuantity: -10,
  });
  assert.ok(Object.values(result).every(Number.isFinite));
  assert.ok(result.inversion >= 0);
});

test('stress reproducible de 500 cálculos produce resultados finitos', () => {
  let seed = 0x5eed;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x1_0000_0000;
  };
  const resources = [{ tier: 'T8.2', tela: 190000, lingote: 240000, tablas: 213000, cuero: 233000 }];
  for (let i = 0; i < 500; i += 1) {
    const quantity = Math.floor(random() * 1000);
    const rate = random() * 100;
    const result = calculateCrafting({
      materials: [{ id: 'T8_LEATHER@2', quantity: 12 }, { id: 'T8_ARTEFACT_2H_DUALAXE_KEEPER', quantity: 1 }],
      resources, artifactPrices: { T8_ARTEFACT_2H_DUALAXE_KEEPER: 900000 },
      salePrice: random() * 4_000_000, returnRate: rate, taxRate: random() * 10, itemQuantity: quantity,
    });
    assert.ok(Object.values(result).every(Number.isFinite), `corrida ${i}`);
  }
});

test('flip maneja premium, pérdida, transporte, cero y datos inválidos', () => {
  const premium = calculateFlip({ royalPurchasePrice: 1000, blackMarketBid: 2000, premium: true, transportCost: 100 });
  assert.deepEqual(premium, { saleTax: 4, taxSilver: 80, netSale: 1920, totalCost: 1100, profit: 820, margin: 820 / 1100 * 100 });
  const noPremium = calculateFlip({ royalPurchasePrice: 1000, blackMarketBid: 2000, premium: false });
  assert.equal(noPremium?.taxSilver, 160);
  assert.equal(calculateFlip({ royalPurchasePrice: 1000, blackMarketBid: 500, premium: true })?.profit, -520);
  assert.equal(calculateFlip({ royalPurchasePrice: 0, blackMarketBid: 500, premium: true }), null);
  assert.equal(calculateFlip({ royalPurchasePrice: 500, blackMarketBid: 1000, premium: true, transportCost: -1 }), null);
  assert.equal(calculateFlip({ royalPurchasePrice: Number.NaN, blackMarketBid: 1000, premium: true }), null);
});

test('fechas de precios interpretan UTC y datos faltantes/futuros de forma segura', () => {
  const utc = parseMarketTimestamp('2026-10-18T12:30:00');
  assert.equal(utc, Date.parse('2026-10-18T12:30:00Z'));
  assert.equal(parseMarketTimestamp('0001-01-01T00:00:00'), null);
  assert.equal(getPriceFreshness(undefined), 'missing');
  assert.equal(getPriceFreshness('2099-01-01T00:00:00Z', Date.parse('2026-10-18T00:00:00Z')), 'missing');
  assert.match(formatPriceAge(undefined, 'es'), /Sin datos/);
  assert.match(formatPriceAge('2099-01-01T00:00:00Z', 'es'), /Sin datos/);
});

test('tasas de ciudad y HO permanecen finitas en toda la tabla de calidad/poder', () => {
  for (let quality = 1; quality <= 6; quality += 1) {
    for (let power = 1; power <= 9; power += 1) {
      for (const focus of [false, true]) {
        const rate = getConfiguredReturnRate('hideout', quality, power, focus, 10);
        assert.ok(Number.isFinite(rate) && rate >= 0 && rate < 100, `Q${quality} P${power} foco=${focus}`);
      }
    }
  }
});
