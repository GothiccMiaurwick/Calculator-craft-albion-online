import { calculateAverageSoldPerDay, calculateUnitsLast7Days, getPriceFreshness, parseMarketTimestamp, type HistoryEntry } from './api';
import type { ScopedMarketQuotes, MarketDestination } from './marketPriceKeys';
import { makeMarketPriceKey } from './marketPriceKeys';
import type { AlbionItem, Server } from './items';
import type { ResourceRow } from './AppContext';
import { calculateCrafting, calculateMarketCraftingComparison, getResourceField, isArtifactLikeMaterial } from './calcEngine';
import { getFallbackRecipe } from './fallbacks';
import { getAdjustedFocusCost, getExpectedSalePriceEstimate } from './craftingSpecs';
import { CITIES, normalizeId } from './items';

export type FinderCandidate = {
  item: AlbionItem;
  treeItem: import('./items').TreeItem;
  tier: number;
  enchant: number;
  categoryId: string;
  subcategoryId: string;
  categoryName: string;
  subcategoryName: string;
  treeName: string;
  searchText: string;
};

export type FinderRow = {
  candidate: FinderCandidate;
  market: MarketDestination | null;
  salePrice: number | null;
  saleCity: string;
  saleUpdatedAt: string;
  materialCost: number;
  materialUpdatedAt: string;
  profit: number;
  margin: number;
  focusCost: number;
  soldPerDay: number | null;
  soldDays: number;
  soldDaysWithSales: number;
  soldTotalUnits: number;
  soldUnitsLast7Days: number | null;
  complete: boolean;
  missingMaterials: string[];
  partialQuality: boolean;
  profitable: boolean;
  quoteFreshness: ReturnType<typeof getPriceFreshness>;
  priceWarning?: PriceWarning;
};

export type PriceWarning =
  | { kind: 'atypical'; quotePrice: number; referencePrice: number; ratio: number; reference: 'history' | 'cities'; city: string; quality: number }
  | { kind: 'unreferenced' };

export type FinderRowValues = Omit<FinderRow, 'candidate'>;
export type FinderCalculationContext = {
  allQuotes: ScopedMarketQuotes;
  marketQuotes: ScopedMarketQuotes;
  buyOrderQuotes: Record<string, { value: number; updatedAt: string }>;
  history: Record<string, HistoryEntry[]>;
  server: Server;
  resources: ResourceRow[];
  artifactPrices: Record<string, number>;
  itemOverrides: Record<string, Record<string, number>>;
  allManualSellPrices: Record<string, number>;
  unavailableQuotes: Set<string>;
  materialCityMode: 'cheapest' | 'specific';
  materialCity: string;
  materialOrder: 'sell' | 'buy';
  quality: number | 'expected';
  activeSpecs: Record<string, number>;
  selectedReturnRate: number;
  quantity: number;
  returnMode: 'expected' | 'conservative';
  premium: boolean;
  returnLocation: 'bonus' | 'city' | 'hideout';
  sellDestination: 'royal' | 'blackMarket' | 'best';
  locale: 'es' | 'en';
  maxAgeDays: number;
  soldWindowDays?: number;
  now: number;
};
export type FinderConfigValues = {
  returnLocation: 'bonus' | 'city' | 'hideout';
  dailyBonus: number;
  specsSource: 'max' | 'mine';
  materialOrder: 'sell' | 'buy';
  materialCityMode: 'cheapest' | 'specific';
  materialCity: string;
  sellDestination: 'royal' | 'blackMarket' | 'best';
  quality: number | 'expected';
  maxAgeDays: number;
  soldWindowDays: number;
  sortBy: string;
  quantity: number;
  limit: number;
  useFocus: boolean;
  premium: boolean;
};

const BLACK_MARKET = 'Black Market';
const QUALITY_VALUES = [1, 2, 3, 4, 5] as const;
export const MIN_SOLD_PER_DAY = 1;
export const MIN_DAYS_WITH_SALES = 3;
const ANOMALY_HISTORY_WINDOW_DAYS = 40;
function priceKey(itemId: string, market: MarketDestination, city: string, quality: number, server: Server) {
  return makeMarketPriceKey(server, market, city, quality, itemId);
}
function withinAge(timestamp: string | undefined, days: number, now: number) {
  const parsed = parseMarketTimestamp(timestamp);
  return parsed !== null && parsed <= now + 5 * 60_000 && now - parsed <= days * 24 * 60 * 60_000;
}

function getWeightedHistoryAverage(entries: HistoryEntry[], city: string, quality: number, now: number) {
  const earliest = now - ANOMALY_HISTORY_WINDOW_DAYS * 24 * 60 * 60_000;
  let weightedTotal = 0;
  let totalCount = 0;
  for (const entry of entries) {
    if (entry.location !== city || entry.quality !== quality) continue;
    for (const point of entry.data ?? []) {
      const timestamp = parseMarketTimestamp(point.timestamp);
      if (timestamp === null || timestamp < earliest || timestamp > now + 5 * 60_000
        || !Number.isFinite(point.avg_price) || point.avg_price <= 0
        || !Number.isFinite(point.item_count) || point.item_count <= 0) continue;
      weightedTotal += point.avg_price * point.item_count;
      totalCount += point.item_count;
    }
  }
  return totalCount > 0 ? weightedTotal / totalCount : null;
}

function getMedianOtherCityPrice(
  allQuotes: ScopedMarketQuotes,
  itemId: string,
  city: string,
  quality: number,
  server: Server,
  maxAgeDays: number,
  now: number,
) {
  const values: number[] = [];
  for (const otherCity of CITIES) {
    if (otherCity === city) continue;
    const quote = allQuotes[priceKey(itemId, 'royal', otherCity, quality, server)];
    if (quote?.side === 'sell' && quote.value > 0 && withinAge(quote.updatedAt, maxAgeDays, now)) values.push(quote.value);
  }
  values.sort((a, b) => a - b);
  if (!values.length) return null;
  const middle = Math.floor(values.length / 2);
  return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
}

function getPriceWarning(
  itemId: string,
  market: MarketDestination,
  city: string,
  displayedPrice: number,
  selectedQuality: FinderCalculationContext['quality'],
  context: FinderCalculationContext,
): PriceWarning | undefined {
  if (!(displayedPrice > 0)) return undefined;
  const { allQuotes, history, server, maxAgeDays, now } = context;
  const relevantQualities = selectedQuality === 'expected'
    ? QUALITY_VALUES
    : [Number(selectedQuality) as 1 | 2 | 3 | 4 | 5];
  let referenceFound = false;
  for (const q of relevantQualities) {
    const quote = market === 'blackMarket'
      ? allQuotes[priceKey(itemId, 'blackMarket', BLACK_MARKET, q, server)]
      : allQuotes[priceKey(itemId, 'royal', city, q, server)];
    const quotePrice = quote?.value ?? (relevantQualities.length === 1 ? displayedPrice : 0);
    if (!(quotePrice > 0)) continue;
    const historyAverage = getWeightedHistoryAverage(history[`${server}::${itemId}::${city}::${q}`] ?? [], city, q, now);
    const cityMedian = getMedianOtherCityPrice(allQuotes, itemId, city, q, server, maxAgeDays, now);
    const references = [
      historyAverage === null ? null : { value: historyAverage, kind: 'history' as const, multiplier: 10 },
      cityMedian === null ? null : { value: cityMedian, kind: 'cities' as const, multiplier: 5 },
    ].filter((value): value is { value: number; kind: 'history' | 'cities'; multiplier: number } => value !== null && value.value > 0);
    if (!references.length) continue;
    referenceFound = true;
    for (const reference of references) {
      const ratio = quotePrice / reference.value;
      if (ratio > reference.multiplier) {
        return { kind: 'atypical', quotePrice, referencePrice: reference.value, ratio, reference: reference.kind, city, quality: q };
      }
    }
  }
  return referenceFound ? undefined : { kind: 'unreferenced' };
}

export function calculateFinderRowValues(
  candidate: Pick<FinderCandidate, 'item' | 'tier' | 'enchant'>,
  context: FinderCalculationContext,
): FinderRowValues {
  const { allQuotes, marketQuotes, buyOrderQuotes, history, server, resources, artifactPrices, itemOverrides, allManualSellPrices, unavailableQuotes, materialCityMode, materialCity, materialOrder, quality, activeSpecs, selectedReturnRate, quantity, returnMode, premium, returnLocation, sellDestination, locale, maxAgeDays, now } = context;
  const priceFor = (itemId: string, market: MarketDestination, city: string, q: number) => {
    const key = priceKey(itemId, market, city, q, server);
    const manual = allManualSellPrices[key];
    if (typeof manual === 'number' && manual > 0) return { value: manual, updatedAt: '', city, source: 'manual' as const };
    if (unavailableQuotes.has(key)) return null;
    const quote = allQuotes[key];
    if (quote) return { value: quote.value, updatedAt: quote.updatedAt, city, source: quote.side };
    const historyEntries = history[`${server}::${itemId}::${city}::${q}`] ?? [];
    const historyPoint = historyEntries.flatMap((entry) => entry.data ?? [])
      .filter((point) => point.avg_price > 0 && withinAge(point.timestamp, maxAgeDays, now))
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp))[0];
    return historyPoint ? { value: historyPoint.avg_price, updatedAt: historyPoint.timestamp, city, source: 'history' as const } : null;
  };


    const { item, tier, enchant } = candidate;
    const recipe = getFallbackRecipe(item.id);
    const marketPrices: Record<string, number> = {};
    const materialTimestamps: string[] = [];

    for (const material of recipe) {
      const materialCities = materialCityMode === 'specific' ? [materialCity] : CITIES;
      const materialOffers = materialCities.flatMap((city) => {
        if (materialOrder === 'buy') {
          const buyQuote = buyOrderQuotes[JSON.stringify([material.id, city, 1])];
          return buyQuote && buyQuote.value > 0 && withinAge(buyQuote.updatedAt, maxAgeDays, now)
            ? [{ value: buyQuote.value, city, updatedAt: buyQuote.updatedAt }]
            : [];
        }
        const quote = allQuotes[priceKey(material.id, 'royal', city, 1, server)]
          ?? marketQuotes[priceKey(material.id, 'royal', city, 1, server)];
        return quote && quote.side === 'sell' && withinAge(quote.updatedAt, maxAgeDays, now)
          ? [{ value: quote.value, city, updatedAt: quote.updatedAt }]
          : [];
      }).sort((a, b) => a.value - b.value);
      const chosen = materialOffers[0];
      if (chosen) {
        marketPrices[normalizeId(material.id)] = chosen.value;
        materialTimestamps.push(chosen.updatedAt);
      } else {
        const cachedPrice = Number((itemOverrides[item.id] ?? {})[normalizeId(material.id)]);
        if (cachedPrice > 0) continue;
        if (isArtifactLikeMaterial(material.id) && artifactPrices[normalizeId(material.id)] > 0) continue;
        if (getResourceField(normalizeId(material.id))) continue;
      }
    }

    const citySaleQuotes = CITIES.flatMap((city) => QUALITY_VALUES.flatMap((q) => {
      const quote = priceFor(item.id, 'royal', city, q);
      return quote && quote.source !== 'buy' ? [{ q, quote }] : [];
    }));
    const bmSaleQuotes = QUALITY_VALUES.flatMap((q) => {
      const quote = priceFor(item.id, 'blackMarket', BLACK_MARKET, q);
      return quote && quote.source !== 'sell' ? [{ q, quote }] : [];
    });

    const royalQualityPrices: Partial<Record<1 | 2 | 3 | 4 | 5, number>> = {};
    const royalQualityByCity: Record<string, Partial<Record<1 | 2 | 3 | 4 | 5, number>>> = {};
    for (const { q, quote } of citySaleQuotes) {
      royalQualityByCity[quote.city] ??= {};
      royalQualityByCity[quote.city][q as 1 | 2 | 3 | 4 | 5] = quote.value;
      const previous = royalQualityPrices[q as 1 | 2 | 3 | 4 | 5];
      if (previous === undefined || quote.value < previous) royalQualityPrices[q as 1 | 2 | 3 | 4 | 5] = quote.value;
    }
    const bmQualityPrices: Partial<Record<1 | 2 | 3 | 4 | 5, number>> = {};
    for (const { q, quote } of bmSaleQuotes) bmQualityPrices[q as 1 | 2 | 3 | 4 | 5] = quote.value;

    const calculateEstimate = (market: MarketDestination) => {
      if (quality !== 'expected') {
        const q = Number(quality) as 1 | 2 | 3 | 4 | 5;
        const selected = market === 'royal' ? royalQualityByCity : null;
        if (market === 'royal') {
          const offers = Object.entries(selected ?? {}).flatMap(([city, prices]) => prices[q] ? [{ city, value: prices[q]! }] : []);
          if (!offers.length) return { price: null, city: '', updatedAt: '', partial: false };
          const offer = offers.reduce((best, row) => row.value < best.value ? row : best);
          const meta = priceFor(item.id, 'royal', offer.city, q);
          return { price: offer.value, city: offer.city, updatedAt: meta?.updatedAt ?? '', partial: false };
        }
        const offer = bmSaleQuotes.find((entry) => entry.q === q);
        return offer ? { price: offer.quote.value, city: BLACK_MARKET, updatedAt: offer.quote.updatedAt, partial: false } : { price: null, city: '', updatedAt: '', partial: false };
      }

      if (market === 'royal') {
        const byCity = Object.entries(royalQualityByCity).map(([city, prices]) => {
          const estimate = getExpectedSalePriceEstimate(item, activeSpecs, prices);
          const updatedAt = QUALITY_VALUES.map((q) => priceFor(item.id, 'royal', city, q)?.updatedAt ?? '')
            .filter(Boolean).sort((a, b) => a.localeCompare(b))[0] ?? '';
          return { ...estimate, city, updatedAt };
        }).filter((entry) => entry.price > 0);
        const chosen = byCity.reduce<(typeof byCity)[number] | null>((best, row) => (!best || row.price < best.price ? row : best), null);
        return chosen ? { price: chosen.price, city: chosen.city, updatedAt: chosen.updatedAt, partial: chosen.isPartial } : { price: null, city: '', updatedAt: '', partial: false };
      }
      const estimate = getExpectedSalePriceEstimate(item, activeSpecs, bmQualityPrices);
      const updatedAt = QUALITY_VALUES.map((q) => priceFor(item.id, 'blackMarket', BLACK_MARKET, q)?.updatedAt ?? '')
        .filter(Boolean).sort((a, b) => a.localeCompare(b))[0] ?? '';
      return estimate.price > 0 ? { price: estimate.price, city: BLACK_MARKET, updatedAt, partial: estimate.isPartial } : { price: null, city: '', updatedAt: '', partial: false };
    };

    const royalSale = calculateEstimate('royal');
    const blackSale = calculateEstimate('blackMarket');
    const itemReturnRate = selectedReturnRate;
    const costResult = calculateCrafting({
      materials: recipe,
      resources,
      artifactPrices,
      priceOverrides: itemOverrides[item.id] ?? {},
      marketPrices,
      salePrice: 0,
      returnRate: itemReturnRate,
      taxRate: 0,
      itemQuantity: Math.max(1, quantity),
      returnMode,
    });
    const comparison = calculateMarketCraftingComparison({
      materials: recipe,
      resources,
      artifactPrices,
      priceOverrides: itemOverrides[item.id] ?? {},
      marketPrices,
      returnRate: itemReturnRate,
      itemQuantity: Math.max(1, quantity),
      returnMode,
      royalSalePrice: sellDestination === 'blackMarket' ? null : royalSale.price,
      blackMarketSalePrice: sellDestination === 'royal' ? null : blackSale.price,
      premium,
    });
    const complete = costResult.isComplete;
    const winner = complete ? comparison.winner : null;
    const winningResult = winner === 'royal' ? comparison.royal : winner === 'blackMarket' ? comparison.blackMarket : null;
    const winningSale = winner === 'royal' ? royalSale : winner === 'blackMarket' ? blackSale : null;
    const partialQuality = Boolean(winningSale?.partial);
    const city = returnLocation === 'city'
      ? materialCity
      : returnLocation === 'hideout'
        ? (locale === 'es' ? 'Escondite' : 'Hideout')
        : (locale === 'es' ? 'Ciudad con bono' : 'City bonus');
    const winningCity = winningSale?.city || city;
    const historyEntries = history[`${server}::${item.id}::${winningCity}::${typeof quality === 'number' ? quality : 1}`] ?? [];
    const sold = winningCity === BLACK_MARKET
      ? calculateAverageSoldPerDay(historyEntries, BLACK_MARKET, typeof quality === 'number' ? quality : 1, context.soldWindowDays ?? 7)
      : calculateAverageSoldPerDay(historyEntries, winningCity, typeof quality === 'number' ? quality : 1, context.soldWindowDays ?? 7);
    const saleUpdatedAt = winningSale?.updatedAt ?? '';
    const quoteFreshness = withinAge(saleUpdatedAt, maxAgeDays, now) ? getPriceFreshness(saleUpdatedAt, now) : 'stale';
    const priceWarning = winningSale && winner && winningSale.price !== null
      ? getPriceWarning(item.id, winner, winningCity, winningSale.price, quality, context)
      : undefined;
    const materialUpdatedAt = materialTimestamps.sort((a, b) => (parseMarketTimestamp(a) ?? Infinity) - (parseMarketTimestamp(b) ?? Infinity))[0] ?? '';
    return {
      market: winner,
      salePrice: winningSale?.price ?? null,
      saleCity: winningCity,
      saleUpdatedAt,
      materialCost: costResult.rawTotalCost,
      materialUpdatedAt,
      profit: winningResult?.gananciaNeta ?? 0,
      margin: winningResult?.margenGanancia ?? 0,
      focusCost: getAdjustedFocusCost(item, tier, enchant, activeSpecs),
      soldPerDay: sold.average,
      soldDays: sold.days,
      soldDaysWithSales: sold.daysWithSales,
      soldTotalUnits: sold.totalUnits,
      soldUnitsLast7Days: calculateUnitsLast7Days(historyEntries, winningCity, typeof quality === 'number' ? quality : 1, now),
      complete,
      missingMaterials: costResult.missingMaterials,
      partialQuality,
      profitable: Boolean(winningResult && winningResult.gananciaNeta > 0 && winningResult.isComplete && !partialQuality
        && quoteFreshness !== 'stale' && quoteFreshness !== 'missing'
        && sold.average !== null && sold.average >= MIN_SOLD_PER_DAY
        && sold.daysWithSales >= MIN_DAYS_WITH_SALES
        && priceWarning?.kind !== 'atypical' && priceWarning?.kind !== 'unreferenced'),
      quoteFreshness,
      ...(priceWarning ? { priceWarning } : {}),
    };
}
