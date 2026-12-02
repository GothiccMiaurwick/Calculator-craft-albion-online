import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { getFallbackRecipe } from '../../src/lib/fallbacks';
import { CATEGORIES, CITIES, ENCHANTS, TIERS } from '../../src/lib/items';
import { makeMarketPriceKey, type ScopedMarketQuote, type ScopedMarketQuotes } from '../../src/lib/marketPriceKeys';
import { calculateFinderRowValues, type FinderCalculationContext } from '../../src/lib/profitFinderCalculation';

const FIXED_NOW = Date.parse('2026-11-29T12:00:00.000Z');
const FRESH_AT = '2026-11-29T11:00:00.000Z';

function buildCandidates() {
  return CATEGORIES.flatMap((category) => category.subcategories.flatMap((subcategory) => subcategory.items.flatMap((treeItem) => (
    TIERS.flatMap((tier) => ENCHANTS.flatMap((enchant) => {
      const item = treeItem.tiers[tier]?.[enchant];
      return item && getFallbackRecipe(item.id).length ? [{ item, tier, enchant }] : [];
    }))
  )))).slice(0, 50);
}

function quote(itemId: string, market: 'royal' | 'blackMarket', value: number, updatedAt = FRESH_AT): ScopedMarketQuote {
  const city = market === 'royal' ? CITIES[0] : 'Black Market';
  return { server: 'west', market, city, quality: 1, itemId, value, updatedAt, side: market === 'royal' ? 'sell' : 'buy' };
}

function buildContext(itemIds: string[], materialIds: string[], index = 0): FinderCalculationContext {
  const quotes: ScopedMarketQuotes = {};
  for (const [materialIndex, id] of materialIds.entries()) {
    const materialQuote = quote(id, 'royal', 500 + (materialIndex * 137) % 9_500);
    quotes[makeMarketPriceKey('west', 'royal', materialQuote.city, 1, id)] = materialQuote;
  }
  for (const [itemIndex, id] of itemIds.entries()) {
    const royal = quote(id, 'royal', 2_000_000 + itemIndex * 10_003);
    const blackMarket = quote(id, 'blackMarket', 2_100_000 + (itemIndex % 5) * 4_019);
    quotes[makeMarketPriceKey('west', 'royal', royal.city, 1, id)] = royal;
    quotes[makeMarketPriceKey('west', 'blackMarket', blackMarket.city, 1, id)] = blackMarket;
  }
  const history: FinderCalculationContext['history'] = {};
  for (const [itemIndex, id] of itemIds.entries()) {
    for (const city of [...CITIES, 'Black Market']) {
      const historicalPrice = city === 'Black Market' ? 2_100_000 + (itemIndex % 5) * 4_019 : null;
      history[`west::${id}::${city}::1`] = [{
        item_id: id,
        location: city,
        quality: 1,
        data: [
          { timestamp: '2026-11-27T12:00:00.000Z', avg_price: historicalPrice ?? 1_000, item_count: 700 + index },
          { timestamp: '2026-11-28T12:00:00.000Z', avg_price: historicalPrice ?? 1_100, item_count: 900 + index },
          { timestamp: '2026-11-29T11:00:00.000Z', avg_price: historicalPrice ?? 1_200, item_count: 1_100 + index },
        ],
      }];
    }
  }
  return {
    allQuotes: quotes,
    marketQuotes: {},
    buyOrderQuotes: {},
    history,
    server: 'west',
    resources: [],
    artifactPrices: {},
    itemOverrides: {},
    allManualSellPrices: {},
    unavailableQuotes: new Set(),
    materialCityMode: 'cheapest',
    materialCity: CITIES[0],
    materialOrder: 'sell',
    quality: 1,
    activeSpecs: {},
    selectedReturnRate: 34.6,
    quantity: 2,
    returnMode: 'expected',
    premium: index % 2 === 0,
    returnLocation: 'bonus',
    sellDestination: 'best',
    locale: 'es',
    maxAgeDays: 40,
    now: FIXED_NOW,
  };
}

function findCandidate(id: string) {
  for (const category of CATEGORIES) {
    for (const subcategory of category.subcategories) {
      for (const treeItem of subcategory.items) {
        for (const enchants of Object.values(treeItem.tiers)) {
          for (const item of Object.values(enchants)) {
            if (item.id !== id) continue;
            return {
              item,
              tier: Number(item.id.match(/^T(\d+)_/)?.[1]),
              enchant: Number(item.id.match(/@(\d+)$/)?.[1] ?? 0),
              treeItem,
              categoryId: category.id,
              subcategoryId: subcategory.id,
              categoryName: category.name,
              subcategoryName: subcategory.name,
              treeName: treeItem.name,
              searchText: treeItem.name.toLowerCase(),
            };
          }
        }
      }
    }
  }
  return undefined;
}

function removeItemQuotes(context: FinderCalculationContext, itemId: string) {
  for (const [key, value] of Object.entries(context.allQuotes)) if (value.itemId === itemId) delete context.allQuotes[key];
}

function removeItemHistory(context: FinderCalculationContext, itemId: string) {
  for (const key of Object.keys(context.history)) if (key.startsWith(`west::${itemId}::`)) delete context.history[key];
}

test('50 filas calculadas por el motor compartido mantienen hash de paridad', () => {
  const candidates = buildCandidates();
  assert.equal(candidates.length, 50);
  const ids = candidates.map(({ item }) => item.id);
  const materialIds = [...new Set(candidates.flatMap(({ item }) => getFallbackRecipe(item.id).map(({ id }) => id)))];
  const baseContext = buildContext(ids, materialIds);
  const rows = candidates.map((candidate, index) => calculateFinderRowValues(candidate, { ...baseContext, premium: index % 2 === 0 }));
  // The fixed pre-optimization hash covers established calculation outputs;
  // the new 7-day potential input is tested separately.
  const establishedOutputs = rows.map((row) => {
    const { soldUnitsInWindow, salesWindowDays, ...legacyRow } = row;
    void soldUnitsInWindow;
    void salesWindowDays;
    return legacyRow;
  });
  const checksum = createHash('sha256').update(JSON.stringify(establishedOutputs)).digest('hex');
  assert.equal(checksum, 'f68afa52bf6a178349b484b3ed37040c6c27be7cc6258c17427499043a5ceb13');
});

test('un nuevo precio de material recalcula el costo y la antigüedad mostrada', () => {
  const [candidate] = buildCandidates();
  assert.ok(candidate);
  const recipe = getFallbackRecipe(candidate.item.id);
  const materialIds = recipe.map(({ id }) => id);
  const baseContext = buildContext([candidate.item.id], materialIds);
  const before = calculateFinderRowValues(candidate, baseContext);
  const changedId = recipe[0].id;
  const key = makeMarketPriceKey('west', 'royal', CITIES[0], 1, changedId);
  const updatedQuotes = { ...baseContext.allQuotes };
  const previousQuote = updatedQuotes[key];
  assert.ok(previousQuote);
  updatedQuotes[key] = { ...previousQuote, value: previousQuote.value + 25_000, updatedAt: '2026-11-26T12:00:00.000Z' };
  const after = calculateFinderRowValues(candidate, { ...baseContext, allQuotes: updatedQuotes });
  assert.ok(after.materialCost > before.materialCost);
  assert.notEqual(after.materialUpdatedAt, before.materialUpdatedAt);
});

test('marca como atípico el Casco de guardatumbas T6.2 con la orden de Fort Sterling del ejemplo real', () => {
  const candidate = findCandidate('T6_HEAD_PLATE_UNDEAD@2');
  assert.ok(candidate);
  const materials = getFallbackRecipe(candidate.item.id).map(({ id }) => id);
  const context = buildContext([candidate.item.id], materials);
  removeItemQuotes(context, candidate.item.id);
  removeItemHistory(context, candidate.item.id);
  context.sellDestination = 'royal';
  context.history[`west::${candidate.item.id}::Fort Sterling::1`] = [{
    item_id: candidate.item.id,
    location: 'Fort Sterling',
    quality: 1,
    data: [{ timestamp: '2026-11-28T12:00:00.000Z', avg_price: 95_678, item_count: 100 }],
  }];
  const current = { ...quote(candidate.item.id, 'royal', 97_150_000), city: 'Fort Sterling' };
  context.allQuotes[makeMarketPriceKey('west', 'royal', 'Fort Sterling', 1, candidate.item.id)] = current;
  const row = calculateFinderRowValues(candidate, context);
  assert.equal(row.priceWarning?.kind, 'atypical');
  if (row.priceWarning?.kind !== 'atypical') return;
  assert.equal(row.priceWarning.reference, 'history');
  assert.equal(row.priceWarning.referencePrice, 95_678);
  assert.ok(Math.abs(row.priceWarning.ratio - 1_015.4) < 0.1);
  assert.equal(row.profitable, false);
});

test('marca como atípico un caso sintético con precio 15 veces la media ponderada de 40 días', () => {
  const candidate = findCandidate('T6_HEAD_PLATE_UNDEAD@2');
  assert.ok(candidate);
  const materials = getFallbackRecipe(candidate.item.id).map(({ id }) => id);
  const context = buildContext([candidate.item.id], materials);
  removeItemQuotes(context, candidate.item.id);
  removeItemHistory(context, candidate.item.id);
  context.sellDestination = 'royal';
  context.history[`west::${candidate.item.id}::Fort Sterling::1`] = [{
    item_id: candidate.item.id,
    location: 'Fort Sterling',
    quality: 1,
    data: [{ timestamp: '2026-11-28T12:00:00.000Z', avg_price: 100_000, item_count: 100 }],
  }];
  context.allQuotes[makeMarketPriceKey('west', 'royal', 'Fort Sterling', 1, candidate.item.id)] = {
    ...quote(candidate.item.id, 'royal', 1_500_000), city: 'Fort Sterling',
  };

  const row = calculateFinderRowValues(candidate, context);
  assert.equal(row.priceWarning?.kind, 'atypical');
  if (row.priceWarning?.kind !== 'atypical') return;
  assert.equal(row.priceWarning.reference, 'history');
  assert.equal(row.priceWarning.referencePrice, 100_000);
  assert.equal(row.priceWarning.ratio, 15);
  assert.equal(row.profitable, false);
});

test('una cotización normal con historial y ventas suficientes puede ser rentable', () => {
  const candidate = findCandidate('T6_HEAD_PLATE_UNDEAD@2');
  assert.ok(candidate);
  const materials = getFallbackRecipe(candidate.item.id).map(({ id }) => id);
  const context = buildContext([candidate.item.id], materials);
  removeItemQuotes(context, candidate.item.id);
  removeItemHistory(context, candidate.item.id);
  context.sellDestination = 'royal';
  context.history[`west::${candidate.item.id}::Fort Sterling::1`] = [{
    item_id: candidate.item.id,
    location: 'Fort Sterling',
    quality: 1,
    data: [30, 30, 240].map((item_count, index) => ({ timestamp: `2026-11-${String(26 + index).padStart(2, '0')}T12:00:00.000Z`, avg_price: 95_000, item_count })),
  }];
  context.allQuotes[makeMarketPriceKey('west', 'royal', 'Fort Sterling', 1, candidate.item.id)] = {
    ...quote(candidate.item.id, 'royal', 100_000), city: 'Fort Sterling',
  };
  const row = calculateFinderRowValues(candidate, context);
  assert.equal(row.priceWarning, undefined);
  assert.equal(row.soldPerDay, 100);
  assert.equal(row.soldDaysWithSales, 3);
  assert.equal(row.soldTotalUnits, 300);
  assert.equal(row.soldUnitsInWindow, 300);
  assert.equal(row.salesWindowDays, 7);
  assert.equal(row.soldTotalUnits / 7, row.soldPerDay! * row.soldDaysWithSales / 7);
  assert.equal(row.profitable, true);
});

test('sin historial ni otras ciudades muestra Sin referencia y se excluye de rentables', () => {
  const candidate = findCandidate('T6_HEAD_PLATE_UNDEAD@2');
  assert.ok(candidate);
  const materials = getFallbackRecipe(candidate.item.id).map(({ id }) => id);
  const context = buildContext([candidate.item.id], materials);
  removeItemQuotes(context, candidate.item.id);
  context.history = {};
  context.sellDestination = 'royal';
  context.allQuotes[makeMarketPriceKey('west', 'royal', 'Fort Sterling', 1, candidate.item.id)] = {
    ...quote(candidate.item.id, 'royal', 100_000), city: 'Fort Sterling',
  };
  const row = calculateFinderRowValues(candidate, context);
  assert.equal(row.priceWarning?.kind, 'unreferenced');
  assert.equal(row.profitable, false);
});

test('detecta un precio más de cinco veces la mediana fresca de otras ciudades', () => {
  const candidate = findCandidate('T6_HEAD_PLATE_UNDEAD@2');
  assert.ok(candidate);
  const materials = getFallbackRecipe(candidate.item.id).map(({ id }) => id);
  const context = buildContext([candidate.item.id], materials);
  removeItemQuotes(context, candidate.item.id);
  context.history = {};
  context.quality = 'expected';
  context.sellDestination = 'royal';
  for (const quality of [1, 2, 3, 4, 5] as const) {
    for (const [city, value] of [['Fort Sterling', 600_000], ['Caerleon', quality === 1 ? 100_000 : 10_000_000]] as const) {
      context.allQuotes[makeMarketPriceKey('west', 'royal', city, quality, candidate.item.id)] = {
        ...quote(candidate.item.id, 'royal', value), city, quality,
      };
    }
  }
  const row = calculateFinderRowValues(candidate, context);
  assert.equal(row.saleCity, 'Fort Sterling');
  assert.equal(row.priceWarning?.kind, 'atypical');
  if (row.priceWarning?.kind !== 'atypical') return;
  assert.equal(row.priceWarning.reference, 'cities');
  assert.equal(row.priceWarning.referencePrice, 100_000);
  assert.equal(row.priceWarning.ratio, 6);
});
