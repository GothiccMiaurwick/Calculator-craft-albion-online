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
  for (const id of itemIds) {
    for (const city of [...CITIES, 'Black Market']) {
      history[`west::${id}::${city}::1`] = [{
        item_id: id,
        location: city,
        quality: 1,
        data: [
          { timestamp: '2026-11-27T12:00:00.000Z', avg_price: 1_000, item_count: 700 + index },
          { timestamp: '2026-11-28T12:00:00.000Z', avg_price: 1_100, item_count: 900 + index },
          { timestamp: '2026-11-29T11:00:00.000Z', avg_price: 1_200, item_count: 1_100 + index },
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

test('50 filas calculadas por el motor compartido mantienen hash de paridad', () => {
  const candidates = buildCandidates();
  assert.equal(candidates.length, 50);
  const ids = candidates.map(({ item }) => item.id);
  const materialIds = [...new Set(candidates.flatMap(({ item }) => getFallbackRecipe(item.id).map(({ id }) => id)))];
  const baseContext = buildContext(ids, materialIds);
  const rows = candidates.map((candidate, index) => calculateFinderRowValues(candidate, { ...baseContext, premium: index % 2 === 0 }));
  const checksum = createHash('sha256').update(JSON.stringify(rows)).digest('hex');
  assert.equal(checksum, '493ae90a688b183db02755b511443159eb75b2ee98a833ed7deeacfce8db215e');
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
