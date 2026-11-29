import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { calculateAverageSoldPerDay } from '../../src/lib/api';
import { calculateMarketCraftingComparison } from '../../src/lib/calcEngine';
import { getFallbackRecipe } from '../../src/lib/fallbacks';
import { CATEGORIES, CITIES, ENCHANTS, TIERS, normalizeId } from '../../src/lib/items';

function buildFixedParityResults() {
  const variants = CATEGORIES.flatMap((category) => category.subcategories.flatMap((subcategory) => subcategory.items.flatMap((treeItem) => (
    TIERS.flatMap((tier) => ENCHANTS.flatMap((enchant) => {
      const item = treeItem.tiers[tier]?.[enchant];
      return item ? [{ item, recipe: getFallbackRecipe(item.id) }] : [];
    }))
  )))).filter(({ recipe }) => recipe.length > 0).slice(0, 50);
  const materialIds = [...new Set(variants.flatMap(({ recipe }) => recipe.map((material) => material.id)))].sort();
  const priceOverrides = Object.fromEntries(materialIds.map((id, index) => [normalizeId(id), 500 + (index * 137) % 9_500]));
  const historyRows = variants.map(({ item }, index) => {
    const city = CITIES[index % CITIES.length];
    return {
      item,
      city,
      history: [
        { item_id: item.id, location: city, quality: 1, data: [
          { timestamp: '2026-11-25T12:00:00Z', avg_price: 1_000, item_count: 700 + index },
          { timestamp: '2026-11-26T12:00:00Z', avg_price: 1_100, item_count: 900 + index },
          { timestamp: '2026-11-27T12:00:00Z', avg_price: 1_200, item_count: 1_100 + index },
        ] },
        { item_id: item.id, location: CITIES[(index + 1) % CITIES.length], quality: 1, data: [
          { timestamp: '2026-11-27T12:00:00Z', avg_price: 99_999, item_count: 99_999 },
        ] },
      ],
    };
  });

  return historyRows.map(({ item, city, history }, index) => {
    const comparison = calculateMarketCraftingComparison({
      materials: getFallbackRecipe(item.id),
      resources: [],
      artifactPrices: {},
      priceOverrides,
      royalSalePrice: 2_000_000 + index * 10_003,
      blackMarketSalePrice: 2_100_000 + (index % 5) * 4_019,
      returnRate: 34.6,
      itemQuantity: 2,
      returnMode: 'expected',
      premium: index % 2 === 0,
    });
    const sold = calculateAverageSoldPerDay(history, city, 1);
    return {
      itemId: item.id,
      royalProfit: comparison.royal?.gananciaNeta ?? null,
      blackMarketProfit: comparison.blackMarket?.gananciaNeta ?? null,
      market: comparison.winner,
      soldPerDay: sold.average,
      soldDays: sold.days,
    };
  });
}

test('50 objetos conservan beneficio, ganador RY/BM y Sold/day de la línea base optimizada', () => {
  const results = buildFixedParityResults();
  assert.equal(results.length, 50);
  assert.ok(results.every((row) => row.soldDays === 3 && row.soldPerDay !== null));
  const checksum = createHash('sha256').update(JSON.stringify(results)).digest('hex');
  assert.equal(checksum, 'dc95b7eb7fea8cb51a81b2fb44de12f7f5e0484212f58fae8146a1e6a34a4110');
});

