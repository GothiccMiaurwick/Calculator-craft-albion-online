import assert from 'node:assert/strict';
import test from 'node:test';
import { aggregateMaterialPurchaseQuantities, calculateCrafting, calculateMarketCraftingComparison, getRequiredPurchaseQuantity, roundMoneyToSilver } from '../../src/lib/calcEngine';
import { getFallbackRecipe } from '../../src/lib/fallbacks';
import { CATEGORIES, ENCHANTS, TIERS } from '../../src/lib/items';
import { getConfiguredReturnRate } from '../../src/lib/returnRates';
import { calculateAverageSoldPerDay, calculateHistorySalesWindow, formatPriceAge, getPriceFreshness, parseMarketTimestamp, usableMarketPrice } from '../../src/lib/api';
import { CALCULATOR_TAX_RATES, GAME_CONSTANTS, getMarketplaceTaxRate } from '../../src/lib/gameConstants';
import { makeMarketPriceKey, normalizeScopedMarketQuotes } from '../../src/lib/marketPriceKeys';
import { getExpectedSalePriceEstimate } from '../../src/lib/craftingSpecs';

test('el estimado de calidad renormaliza solo las calidades cotizadas y marca las parciales', () => {
  const item = CATEGORIES[0].subcategories[0].items[0].tiers[4][0];
  const estimate = getExpectedSalePriceEstimate(item, {}, { 1: 100, 5: 500 });
  const expected = (0.689 * 100 + 0.001 * 500) / (0.689 + 0.001);

  assert.ok(Math.abs(estimate.price - expected) < 1e-9);
  assert.equal(estimate.isPartial, true);
  assert.deepEqual(estimate.availableQualities, [1, 5]);
  assert.deepEqual(estimate.missingQualities, [2, 3, 4]);
});

test('un único precio cotizado se usa como esperado completo tras renormalizar su peso', () => {
  const item = CATEGORIES[0].subcategories[0].items[0].tiers[4][0];
  const estimate = getExpectedSalePriceEstimate(item, {}, { 3: 9_876 });

  assert.equal(estimate.price, 9_876);
  assert.equal(estimate.isPartial, true);
});

test('redondeo monetario aplica los empates de medio hacia afuera de cero', () => {
  assert.equal(roundMoneyToSilver(382_132.5), 382_133);
  assert.equal(roundMoneyToSilver(-382_132.5), -382_133);
});

test('calculateCrafting conserva la política monetaria para empates positivos y negativos', () => {
  const positive = calculateCrafting({
    materials: [], resources: [], artifactPrices: {}, salePrice: 382_132.5,
    returnRate: 0, taxRate: 0,
  });
  const negative = calculateCrafting({
    materials: [{ id: 'T4_ARTEFACT_MAIN_CARVINGSWORD', quantity: 1 }],
    resources: [], artifactPrices: {}, priceOverrides: { T4_ARTEFACT_MAIN_CARVINGSWORD: 382_132.5 },
    salePrice: 0, returnRate: 0, taxRate: 0,
  });

  assert.equal(positive.gananciaNeta, 382_133);
  assert.equal(negative.gananciaNeta, -382_133);
});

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

test('retorno esperado incluye todos los crafts y modo conservador redondea hacia abajo', () => {
  // Manual esperado: 8 × cantidad × (1 - RRR); RRR 37.6% => 0.624, con foco 47.9% => 0.521.
  for (const quantity of [1, 10, 100]) {
    assert.equal(getRequiredPurchaseQuantity(8, quantity, 37.6, true), 8 * quantity * 0.624);
    assert.equal(getRequiredPurchaseQuantity(8, quantity, 47.9, true), 8 * quantity * 0.521);
  }
  assert.equal(getRequiredPurchaseQuantity(8, 1, 37.6, true, 'conservative'), 5);
  assert.equal(getRequiredPurchaseQuantity(8, 10, 37.6, true, 'conservative'), 50);
  assert.equal(getRequiredPurchaseQuantity(8, 100, 37.6, true, 'conservative'), 500);
  assert.equal(getRequiredPurchaseQuantity(1, 50, 100, false), 50);
});

test('cálculo esperado coincide con el cálculo manual para 1, 10 y 100 unidades', () => {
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

  for (const itemQuantity of [1, 10, 100]) {
    const result = calculateCrafting({ ...input, itemQuantity });
    const rawCost = itemQuantity * (8 * 100 + 500);
    const netCost = itemQuantity * (8 * 100 * 0.624 + 500);
    assert.equal(result.rawTotalCost, rawCost);
    assert.equal(result.netExpectedCost, roundMoneyToSilver(netCost));
    assert.equal(result.returnValue, roundMoneyToSilver(rawCost - netCost));
    assert.equal(result.initialCash, rawCost);
  }
});

test('calculateCrafting marca faltantes y no declara completa una receta con materiales sin precio', () => {
  const result = calculateCrafting({
    materials: getFallbackRecipe('T8_2H_DUALAXE_KEEPER@2'),
    resources: [{ tier: 'T8.2', tela: 0, lingote: 500, tablas: 500, cuero: 0 }],
    artifactPrices: {},
    salePrice: 20_000,
    returnRate: 0,
    taxRate: 0,
  });

  assert.equal(result.isComplete, false);
  assert.deepEqual(result.missingMaterials, ['T8_ARTEFACT_2H_DUALAXE_KEEPER']);
  assert.equal(result.inversion, 16_000);
  assert.equal(result.gananciaNeta, 4_000, 'el motor conserva el cálculo parcial, pero la fila debe bloquearlo como rentable');
});

test('calculateCrafting considera el precio cero como faltante', () => {
  const result = calculateCrafting({
    materials: [{ id: 'T4_ARTEFACT_MAIN_CARVINGSWORD', quantity: 1 }],
    resources: [],
    artifactPrices: {},
    marketPrices: { T4_ARTEFACT_MAIN_CARVINGSWORD: 0 },
    salePrice: 10_000,
    returnRate: 0,
    taxRate: 0,
  });

  assert.equal(result.isComplete, false);
  assert.deepEqual(result.missingMaterials, ['T4_ARTEFACT_MAIN_CARVINGSWORD']);
});

test('calculateCrafting considera el precio nulo como faltante', () => {
  const result = calculateCrafting({
    materials: [{ id: 'T4_ARTEFACT_MAIN_CARVINGSWORD', quantity: 1 }],
    resources: [],
    artifactPrices: { T4_ARTEFACT_MAIN_CARVINGSWORD: null as unknown as number },
    salePrice: 10_000,
    returnRate: 0,
    taxRate: 0,
  });

  assert.equal(result.isComplete, false);
  assert.deepEqual(result.missingMaterials, ['T4_ARTEFACT_MAIN_CARVINGSWORD']);
});

test('calculateCrafting marca completa una receta con todos sus precios válidos', () => {
  const result = calculateCrafting({
    materials: [
      { id: 'T4_METALBAR', quantity: 8 },
      { id: 'T4_ARTEFACT_MAIN_CARVINGSWORD', quantity: 1 },
    ],
    resources: [{ tier: 'T4.0', tela: 0, lingote: 100, tablas: 0, cuero: 0 }],
    artifactPrices: { T4_ARTEFACT_MAIN_CARVINGSWORD: 500 },
    salePrice: 10_000,
    returnRate: 0,
    taxRate: 0,
  });

  assert.equal(result.isComplete, true);
  assert.deepEqual(result.missingMaterials, []);
  assert.equal(result.inversion, 1_300);
});

test('resultado de Espada Ancha T4.0 coincide con la referencia de AlbionPrinter', () => {
  const result = calculateCrafting({
    materials: getFallbackRecipe('T4_MAIN_SWORD'),
    resources: [{ tier: 'T4.0', tela: 0, lingote: 26_939, tablas: 0, cuero: 35_940 }],
    artifactPrices: {},
    salePrice: 382_794,
    returnRate: 24.8,
    taxRate: 6.5,
  });

  assert.equal(result.rawTotalCost, 718_544);
  assert.equal(result.inversion, 540_345);
  assert.equal(result.gananciaNeta, -182_433);
  assert.equal(result.margenGanancia, -33.8);
});

test('Espada Ancha T4–T8 y encantamientos .0–.4 conserva el mismo modelo de cálculo', () => {
  for (const tier of TIERS) {
    for (const enchant of ENCHANTS) {
      const itemId = `T${tier}_MAIN_SWORD${enchant ? `@${enchant}` : ''}`;
      const materials = getFallbackRecipe(itemId);
      const tierLabel = `T${tier}.${enchant}`;
      const resources = [{
        tier: tierLabel,
        tela: 0,
        lingote: 20_000 + tier * 1_000 + enchant * 100,
        tablas: 0,
        cuero: 30_000 + tier * 1_000 + enchant * 100,
      }];
      const prices = { METALBAR: resources[0].lingote, LEATHER: resources[0].cuero };
      const rawCost = materials.reduce((sum, material) => {
        const materialType = material.id.includes('METALBAR') ? 'METALBAR' : 'LEATHER';
        return sum + prices[materialType] * material.quantity;
      }, 0);
      const investment = materials.reduce((sum, material) => {
        const materialType = material.id.includes('METALBAR') ? 'METALBAR' : 'LEATHER';
        const requiredQuantity = getRequiredPurchaseQuantity(material.quantity, 1, 24.8, true);
        return sum + prices[materialType] * requiredQuantity;
      }, 0);
      const result = calculateCrafting({
        materials,
        resources,
        artifactPrices: {},
        salePrice: 382_794,
        returnRate: 24.8,
        taxRate: 6.5,
      });
      const expectedProfit = Math.round(382_794 * (1 - 0.065) - investment);

      assert.equal(result.rawTotalCost, rawCost, `${tierLabel}: coste bruto`);
      assert.equal(result.inversion, roundMoneyToSilver(investment), `${tierLabel}: inversión`);
      assert.equal(result.gananciaNeta, expectedProfit, `${tierLabel}: beneficio neto`);
      assert.equal(result.margenGanancia, Number((expectedProfit / investment * 100).toFixed(1)), `${tierLabel}: margen`);
    }
  }
});

test('agregación del planner agrupa por material y tasa antes de redondear el retorno', () => {
  const combined = aggregateMaterialPurchaseQuantities([
    { id: 'T5_LEATHER', perCraftQuantity: 16, itemQuantity: 100, returnRate: 37.6, returnEligible: true },
    { id: 'T5_LEATHER', perCraftQuantity: 16, itemQuantity: 50, returnRate: 37.6, returnEligible: true },
  ]);
  assert.deepEqual(combined, [{ id: 'T5_LEATHER', quantity: 1497.6 }]);

  const repeated = aggregateMaterialPurchaseQuantities([1, 2, 3].map(() => ({
    id: 'T5_LEATHER', perCraftQuantity: 16, itemQuantity: 50, returnRate: 37.6, returnEligible: true,
  })));
  assert.deepEqual(repeated, [{ id: 'T5_LEATHER', quantity: 1497.6 }]);

  const separateRates = aggregateMaterialPurchaseQuantities([
    { id: 'T5_LEATHER', perCraftQuantity: 16, itemQuantity: 50, returnRate: 37.6, returnEligible: true },
    { id: 'T5_LEATHER', perCraftQuantity: 16, itemQuantity: 50, returnRate: 24.8, returnEligible: true },
  ]);
  assert.deepEqual(separateRates, [{ id: 'T5_LEATHER', quantity: 1100.8 }]);
  assert.deepEqual(aggregateMaterialPurchaseQuantities([
    { id: 'T5_LEATHER', perCraftQuantity: 16, itemQuantity: 100, returnRate: 37.6, returnEligible: true, returnMode: 'conservative' },
  ]), [{ id: 'T5_LEATHER', quantity: 999 }]);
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
  assert.ok(Object.values(result).filter((value): value is number => typeof value === 'number').every(Number.isFinite));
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
    assert.ok(Object.values(result).filter((value): value is number => typeof value === 'number').every(Number.isFinite), `corrida ${i}`);
  }
});

test('fechas de precios interpretan UTC y datos faltantes/futuros de forma segura', () => {
  const utc = parseMarketTimestamp('2026-10-18T12:30:00');
  assert.equal(utc, Date.parse('2026-10-18T12:30:00Z'));
  assert.equal(parseMarketTimestamp('0001-01-01T00:00:00'), null);
  assert.equal(getPriceFreshness(undefined), 'missing');
  assert.equal(usableMarketPrice(0, '2026-10-18T12:30:00Z'), 0);
  assert.equal(usableMarketPrice(100, '0001-01-01T00:00:00'), 0);
  assert.equal(usableMarketPrice(100, '2026-10-18T12:30:00Z'), 100);
  assert.equal(getPriceFreshness('2026-10-17T00:00:00Z', Date.parse('2026-10-18T00:00:00Z')), 'stale');
  assert.equal(getPriceFreshness('2026-10-18T00:00:00Z', Date.parse('2026-10-18T00:30:00Z')), 'aging');
  assert.equal(getPriceFreshness('2099-01-01T00:00:00Z', Date.parse('2026-10-18T00:00:00Z')), 'missing');
  assert.match(formatPriceAge(undefined, 'es'), /Sin datos/);
  assert.match(formatPriceAge('2099-01-01T00:00:00Z', 'es'), /Sin datos/);
});

test('una cotización antigua se clasifica como obsoleta para separar el conteo de rentables', () => {
  const now = Date.parse('2026-10-18T12:00:00Z');
  assert.equal(getPriceFreshness('2026-10-16T11:59:59Z', now), 'stale');
  assert.equal(getPriceFreshness('2026-10-18T11:59:00Z', now), 'fresh');
});

test('Sold / day promedia volumen en los siete días reales con historial', () => {
  const history = [{
    item_id: 'T4_2H_HAMMER',
    location: 'Bridgewatch',
    quality: 1,
    data: [10, 20, 30, 40, 50, 60, 70].map((item_count, index) => ({
      timestamp: `2026-11-${String(index + 1).padStart(2, '0')}T00:00:00Z`,
      avg_price: 100,
      item_count,
    })),
  }];

  assert.deepEqual(calculateAverageSoldPerDay(history, 'Bridgewatch'), { average: 40, days: 7, daysWithSales: 7, totalUnits: 280 });
});

test('Sold / day divide entre los días disponibles y no entre siete fijos', () => {
  const history = [{
    item_id: 'T4_2H_HAMMER',
    location: 'Lymhurst',
    quality: 1,
    data: [12, 24, 36].map((item_count, index) => ({
      timestamp: `2026-11-${String(index + 1).padStart(2, '0')}T00:00:00Z`,
      avg_price: 100,
      item_count,
    })),
  }];

  assert.deepEqual(calculateAverageSoldPerDay(history, 'Lymhurst'), { average: 24, days: 3, daysWithSales: 3, totalUnits: 72 });
});

test('Sold / day devuelve ausencia explícita si no hay historial para esa ciudad', () => {
  const history = [{
    item_id: 'T4_2H_HAMMER',
    location: 'Bridgewatch',
    quality: 1,
    data: [],
  }];

  assert.deepEqual(calculateAverageSoldPerDay(history, 'Bridgewatch'), { average: null, days: 0, daysWithSales: 0, totalUnits: 0 });
});

test('Sold / day solo usa la ciudad indicada por la fila aunque haya varias ciudades', () => {
  const history = [
    {
      item_id: 'T4_2H_HAMMER',
      location: 'Bridgewatch',
      quality: 1,
      data: [{ timestamp: '2026-11-01T00:00:00Z', avg_price: 100, item_count: 100 }],
    },
    {
      item_id: 'T4_2H_HAMMER',
      location: 'Black Market',
      quality: 1,
      data: [
        { timestamp: '2026-11-01T00:00:00Z', avg_price: 100, item_count: 8 },
        { timestamp: '2026-11-02T00:00:00Z', avg_price: 100, item_count: 12 },
      ],
    },
    {
      item_id: 'T4_2H_HAMMER',
      location: 'Black Market',
      quality: 2,
      data: [{ timestamp: '2026-11-03T00:00:00Z', avg_price: 100, item_count: 1000 }],
    },
  ];

  assert.deepEqual(calculateAverageSoldPerDay(history, 'Black Market'), { average: 10, days: 2, daysWithSales: 2, totalUnits: 20 });
});

test('Sold / day 1 con una venta en un solo día informa que hubo ventas en 1 día', () => {
  const history = [{ item_id: 'T4_ITEM', location: 'Bridgewatch', quality: 1, data: [{ timestamp: '2026-11-01T00:00:00Z', avg_price: 10, item_count: 1 }] }];
  assert.deepEqual(calculateAverageSoldPerDay(history, 'Bridgewatch'), { average: 1, days: 1, daysWithSales: 1, totalUnits: 1 });
});

test('Sold / day 1 con ventas en los siete días distingue su cobertura completa', () => {
  const history = [{ item_id: 'T4_ITEM', location: 'Bridgewatch', quality: 1, data: Array.from({ length: 7 }, (_, index) => ({ timestamp: `2026-11-${String(index + 1).padStart(2, '0')}T00:00:00Z`, avg_price: 10, item_count: 1 })) }];
  assert.deepEqual(calculateAverageSoldPerDay(history, 'Bridgewatch'), { average: 1, days: 7, daysWithSales: 7, totalUnits: 7 });
});

test('Sold / day cuenta solo los días de la ventana que tuvieron ventas', () => {
  const history = [{ item_id: 'T4_ITEM', location: 'Bridgewatch', quality: 1, data: [0, 0, 1, 0, 1, 0, 1].map((item_count, index) => ({ timestamp: `2026-11-${String(index + 1).padStart(2, '0')}T00:00:00Z`, avg_price: 10, item_count })) }];
  assert.deepEqual(calculateAverageSoldPerDay(history, 'Bridgewatch'), { average: 3 / 7, days: 7, daysWithSales: 3, totalUnits: 3 });
});

test('Sold / day limita los días de cobertura a la ventana más reciente sin cambiar el promedio', () => {
  const history = [{ item_id: 'T4_ITEM', location: 'Bridgewatch', quality: 1, data: Array.from({ length: 8 }, (_, index) => ({ timestamp: `2026-11-${String(index + 1).padStart(2, '0')}T00:00:00Z`, avg_price: 10, item_count: index < 7 ? 1 : 0 })) }];
  assert.deepEqual(calculateAverageSoldPerDay(history, 'Bridgewatch'), { average: 7 / 8, days: 8, daysWithSales: 6, totalUnits: 7 });
});

test('Sold / day and daily potential share the same seven newest history dates', () => {
  const history = [{ item_id: 'T4_ITEM', location: 'Bridgewatch', quality: 1, data: [100, 4, 0, 2, 0, 5, 0, 3].map((item_count, index) => ({ timestamp: `2026-11-${String(index + 1).padStart(2, '0')}T00:00:00Z`, avg_price: 10, item_count })) }];
  const window = calculateHistorySalesWindow(history, 'Bridgewatch', 1, 7);
  assert.deepEqual(window, {
    average: 3.5, days: 7, daysWithSales: 4, totalUnits: 14,
    dates: ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06', '2026-11-07', '2026-11-08'],
  });
  assert.equal(window!.totalUnits / 7, window!.average! * window!.daysWithSales / 7);
});

test('suma del planificador coincide con el beneficio de sus filas configuradas', () => {
  const rows = [
    calculateCrafting({ materials: [], resources: [], artifactPrices: {}, salePrice: 10000, returnRate: 15.3,
      taxRate: 4, listingFeeRate: 2.5, saleExecution: 'sellOrder', itemQuantity: 2 }),
    calculateCrafting({ materials: [], resources: [], artifactPrices: {}, salePrice: 5000, returnRate: 43.5,
      taxRate: 8, listingFeeRate: 2.5, saleExecution: 'instant', itemQuantity: 3 }),
  ];
  const plannerTotal = rows.reduce((sum, row) => sum + row.gananciaNeta, 0);
  assert.equal(plannerTotal, 35000 - 800 - 500 - 1200);
});

test('tasas de ciudad y HO permanecen finitas en toda la tabla de calidad/poder', () => {
  // Ciudad con especialidad: 100 × 32.9753709653 / (100 + 32.9753709653) = 24.7981%.
  assert.ok(Math.abs(getConfiguredReturnRate('city', 1, 1, false, 0) - 24.79810413455123) < 1e-10);
  // Ciudad con foco: suma 59 puntos al bono de producción antes de convertirlo a retorno.
  assert.ok(Math.abs(getConfiguredReturnRate('cityFocus', 1, 1, false, 0) - 47.909984756279776) < 1e-10);
  // HO Q1/P1: 1% de bono da 100 × 1 / 101 = 0.9901%; con foco, (1 + 59)% da 37.5%.
  assert.ok(Math.abs(getConfiguredReturnRate('hideout', 1, 1, false, 0) - 0.9900990099009901) < 1e-10);
  assert.equal(getConfiguredReturnRate('hideout', 1, 1, true, 0), 37.5);
  for (let quality = 1; quality <= 6; quality += 1) {
    for (let power = 1; power <= 9; power += 1) {
      for (const focus of [false, true]) {
        const rate = getConfiguredReturnRate('hideout', quality, power, focus, 10);
        assert.ok(Number.isFinite(rate) && rate >= 0 && rate < 100, `Q${quality} P${power} foco=${focus}`);
      }
    }
  }
});

test('impuesto de venta y setup fee se aplican según premium y modo de ejecución', () => {
  assert.equal(getMarketplaceTaxRate(true, 'instant'), 4);
  assert.equal(getMarketplaceTaxRate(false, 'instant'), 8);
  assert.equal(getMarketplaceTaxRate(true, 'sellOrder'), 6.5);
  assert.equal(getMarketplaceTaxRate(false, 'sellOrder'), 10.5);
  assert.equal(GAME_CONSTANTS.marketplace.currentValuesVerified, false);
  const sale = calculateCrafting({
    materials: [], resources: [], artifactPrices: {}, salePrice: 10000, itemQuantity: 1,
    returnRate: 0, taxRate: 4, listingFeeRate: 2.5, saleExecution: 'instant',
  });
  assert.equal(sale.saleTaxAmount, 400);
  assert.equal(sale.listingFeeAmount, 0);
  const order = calculateCrafting({
    materials: [], resources: [], artifactPrices: {}, salePrice: 10000, itemQuantity: 1,
    returnRate: 0, taxRate: 4, listingFeeRate: 2.5, saleExecution: 'sellOrder',
  });
  assert.equal(order.saleTaxAmount, 400);
  assert.equal(order.listingFeeAmount, 250);
});

test('comparación Royal/BM usa cargos propios y cambia el ganador cerca del empate', () => {
  const shared = {
    materials: [{ id: 'T4_METALBAR', quantity: 1 }],
    resources: [],
    artifactPrices: {},
    priceOverrides: { T4_METALBAR: 50_000 },
    marketPrices: {},
    returnRate: 0,
    royalSalePrice: 100_000,
    blackMarketSalePrice: 97_340,
  };

  const withPremium = calculateMarketCraftingComparison({ ...shared, premium: true });
  assert.equal(withPremium.royal?.saleTaxAmount, 4_000);
  assert.equal(withPremium.royal?.listingFeeAmount, 2_500);
  assert.equal(withPremium.blackMarket?.saleTaxAmount, 3_894);
  assert.equal(withPremium.blackMarket?.listingFeeAmount, 0);
  assert.equal(withPremium.winner, 'royal');

  const withoutPremium = calculateMarketCraftingComparison({ ...shared, premium: false });
  assert.equal(withoutPremium.royal?.saleTaxAmount, 8_000);
  assert.equal(withoutPremium.royal?.listingFeeAmount, 2_500);
  assert.equal(withoutPremium.blackMarket?.saleTaxAmount, 7_787);
  assert.equal(withoutPremium.blackMarket?.listingFeeAmount, 0);
  assert.equal(withoutPremium.winner, 'blackMarket');
});

test('comparación no sustituye una cotización ausente por el otro mercado', () => {
  const input = {
    materials: [{ id: 'T4_METALBAR', quantity: 1 }],
    resources: [],
    artifactPrices: {},
    priceOverrides: { T4_METALBAR: 10_000 },
    marketPrices: {},
    returnRate: 0,
    premium: true,
    royalSalePrice: null,
    blackMarketSalePrice: 20_000,
  };
  const onlyBm = calculateMarketCraftingComparison(input);
  assert.equal(onlyBm.royal, null);
  assert.ok(onlyBm.blackMarket);
  assert.equal(onlyBm.winner, 'blackMarket');

  const neither = calculateMarketCraftingComparison({ ...input, blackMarketSalePrice: null });
  assert.equal(neither.royal, null);
  assert.equal(neither.blackMarket, null);
  assert.equal(neither.winner, null);
  const zeroRoyal = calculateMarketCraftingComparison({ ...input, royalSalePrice: 0 });
  assert.equal(zeroRoyal.royal, null);
  assert.equal(zeroRoyal.winner, 'blackMarket');
});

test('claves de cotización aíslan servidor, mercado, ciudad, calidad e ítem', () => {
  const key = makeMarketPriceKey('west', 'royal', 'Bridgewatch', 1, 'T8_MAIN_AXE@1');
  const base = {
    server: 'west' as const,
    market: 'royal' as const,
    city: 'Bridgewatch',
    quality: 1,
    itemId: 'T8_MAIN_AXE@1',
    value: 100,
    updatedAt: '2026-11-21T12:00:00Z',
    side: 'sell' as const,
  };
  const normalized = normalizeScopedMarketQuotes({ [key]: base });
  assert.deepEqual(normalized[key], base);
  assert.notEqual(key, makeMarketPriceKey('west', 'blackMarket', 'Black Market', 1, base.itemId));
  assert.notEqual(key, makeMarketPriceKey('east', 'royal', base.city, 1, base.itemId));
  assert.notEqual(key, makeMarketPriceKey('west', 'royal', base.city, 2, base.itemId));
  assert.deepEqual(normalizeScopedMarketQuotes({ [key]: { ...base, value: 0 } }), {});
});

test('planner tax and one-bag T8.4 net result match the 10.5% no-premium calculator settings', () => {
  const bag = calculateCrafting({
    materials: [
      { id: 'T8_CLOTH', quantity: 8 },
      { id: 'T8_LEATHER', quantity: 8 },
    ],
    resources: [],
    artifactPrices: {},
    priceOverrides: { T8_CLOTH: 1_000_000, T8_LEATHER: 1_000_000 },
    salePrice: 1_000_000,
    returnRate: 24.8,
    returnMode: 'expected',
    taxRate: CALCULATOR_TAX_RATES.nonPremium,
    itemQuantity: 1,
  });

  assert.equal(bag.initialCash, 16_000_000);
  assert.equal(bag.netExpectedCost, 12_032_000);
  assert.equal(bag.gananciaNeta, -11_137_000);
});

test('tarifa de estación solo se calcula con Item Value y tarifa conocidos', () => {
  assert.equal(calculateCrafting({
    materials: [], resources: [], artifactPrices: {}, salePrice: 0, returnRate: 0, taxRate: 0,
    stationItemValue: 384, stationRatePer100Nutrition: 500,
  }).stationFee, 216); // 384 × .1125 × 1 × 500 / 100
  assert.equal(calculateCrafting({
    materials: [], resources: [], artifactPrices: {}, salePrice: 0, returnRate: 0, taxRate: 0,
  }).stationFee, null);
});
