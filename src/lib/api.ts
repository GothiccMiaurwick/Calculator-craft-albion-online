import { Server, normalizeId } from './items';
import { getFallbackRecipe, type FallbackMaterial } from './fallbacks';
import { GAME_CONSTANTS } from './gameConstants';
import { fetchMarketJson } from './marketRequest';

export interface MarketPrice {
  item_id: string;
  city: string;
  quality: number;
  sell_price_min: number;
  sell_price_min_date: string;
  buy_price_max: number;
  buy_price_max_date: string;
  source?: string;
  region?: Server;
}

const MAX_MARKET_IDS_PER_REQUEST = 80;
const MAX_MARKET_REQUEST_URL_LENGTH = 6_000;

function splitIdsForUrl(ids: string[], createUrl: (batch: string[]) => string) {
  const batches: string[][] = [];
  let current: string[] = [];
  for (const id of ids) {
    const candidate = [...current, id];
    if (current.length > 0 && (candidate.length > MAX_MARKET_IDS_PER_REQUEST || createUrl(candidate).length > MAX_MARKET_REQUEST_URL_LENGTH)) {
      batches.push(current);
      current = [id];
    } else {
      current = candidate;
    }
    if (createUrl(current).length > MAX_MARKET_REQUEST_URL_LENGTH) {
      throw new Error('A single item ID exceeds the supported market request URL length.');
    }
  }
  if (current.length) batches.push(current);
  return batches;
}

function makePricesUrl(ids: string[], server: Server, cities: string[]) {
  const query = new URLSearchParams({
    ids: ids.join(','),
    server,
    locations: cities.join(','),
    qualities: '1,2,3,4,5',
  });
  return `/api/proxy/prices?${query.toString()}`;
}

export function usableMarketPrice(value: unknown, timestamp?: string): number {
  const price = Number(value);
  return Number.isFinite(price) && price > 0 && parseMarketTimestamp(timestamp) !== null ? price : 0;
}

const REFINING_BONUS_CITY_BY_ITEM_PREFIX: Array<[RegExp, string]> = [
  [/^T\d+_(?:CLOTH|FIBER)(?:_|@|$)/, 'Lymhurst'],
  [/^T\d+_(?:METALBAR|ORE)(?:_|@|$)/, 'Thetford'],
  [/^T\d+_(?:LEATHER|HIDE)(?:_|@|$)/, 'Martlock'],
  [/^T\d+_(?:PLANKS|WOOD)(?:_|@|$)/, 'Fort Sterling'],
  [/^T\d+_(?:STONEBLOCK|ROCK)(?:_|@|$)/, 'Bridgewatch'],
];

export function getRefiningBonusCity(itemId: string): string | undefined {
  const normalized = normalizeId(itemId);
  return REFINING_BONUS_CITY_BY_ITEM_PREFIX.find(([pattern]) => pattern.test(normalized))?.[1];
}

export async function fetchPrices(
  itemIds: string[],
  server: Server,
  cities: string[],
  onRateLimitRetry?: (waitMilliseconds: number) => void,
): Promise<MarketPrice[]> {
  if (itemIds.length === 0) return [];

  // Albion Data uses *_LEVELn@n for enchanted resources, while recipe and
  // calculator IDs use the shorter *_RESOURCE@n form.
  const requestedByMarketId = new Map<string, string>();
  const marketIds = itemIds.map((id) => {
    const normalized = normalizeId(id);
    const match = normalized.match(/^(T\d+_(?:METALBAR|LEATHER|PLANKS|FIBER|CLOTH))(?:_LEVEL([1-4]))?(?:@([1-4]))?$/);
    if (!match) return id;
    const level = match[2] ?? match[3];
    if (!level) return id;
    const marketId = `${match[1]}_LEVEL${level}@${level}`;
    requestedByMarketId.set(marketId, id);
    return marketId;
  });
  const batches = splitIdsForUrl(marketIds, (batch) => makePricesUrl(batch, server, cities));
  const rows: MarketPrice[] = [];
  for (const batch of batches) {
    const batchRows = await fetchMarketJson<MarketPrice[]>(makePricesUrl(batch, server, cities), { onRateLimitRetry });
    rows.push(...batchRows);
  }
  return rows.map((row) => ({
    ...row,
    sell_price_min: usableMarketPrice(row.sell_price_min, row.sell_price_min_date),
    buy_price_max: usableMarketPrice(row.buy_price_max, row.buy_price_max_date),
    source: GAME_CONSTANTS.marketData.sourceName,
    region: server,
    item_id: requestedByMarketId.get(row.item_id) ?? row.item_id,
  }));
}

export interface HistoryPoint {
  timestamp: string;
  avg_price: number;
  item_count: number;
}

export interface HistoryEntry {
  item_id: string;
  location: string;
  quality: number;
  data: HistoryPoint[];
}

export interface AverageSoldPerDay {
  average: number | null;
  days: number;
  daysWithSales: number;
  totalUnits: number;
}

export interface HistorySalesWindow extends AverageSoldPerDay {
  dates: string[];
}

/** Uses the newest N UTC date buckets returned for one item, city and quality. */
export function calculateHistorySalesWindow(
  history: HistoryEntry[],
  location: string,
  quality = 1,
  windowDays = 7,
): HistorySalesWindow | null {
  const volumeByDay = new Map<string, number>();
  for (const entry of history) {
    if (entry.location !== location || entry.quality !== quality) continue;
    for (const point of entry.data ?? []) {
      const timestamp = parseMarketTimestamp(point.timestamp);
      if (timestamp === null || !Number.isFinite(point.item_count) || point.item_count < 0) continue;
      const day = new Date(timestamp).toISOString().slice(0, 10);
      volumeByDay.set(day, (volumeByDay.get(day) ?? 0) + point.item_count);
    }
  }

  const limit = Math.max(0, Math.floor(windowDays));
  if (limit === 0) return null;
  const dates = [...volumeByDay.keys()].sort().slice(-limit);
  if (dates.length === 0) return null;
  const totalUnits = dates.reduce((total, day) => total + (volumeByDay.get(day) ?? 0), 0);
  const daysWithSales = dates.filter((day) => (volumeByDay.get(day) ?? 0) > 0).length;
  return {
    average: daysWithSales > 0 ? totalUnits / daysWithSales : null,
    days: dates.length,
    daysWithSales,
    totalUnits,
    dates,
  };
}

/** Units reported in the current UTC day and previous six days. Missing dates contribute zero. */
export function calculateUnitsLast7Days(
  history: HistoryEntry[],
  location: string,
  quality = 1,
  now = Date.now(),
): number | null {
  const volumeByDay = new Map<string, number>();
  let hasValidPoint = false;
  for (const entry of history) {
    if (entry.location !== location || entry.quality !== quality) continue;
    for (const point of entry.data ?? []) {
      const timestamp = parseMarketTimestamp(point.timestamp);
      if (timestamp === null || !Number.isFinite(point.item_count) || point.item_count < 0) continue;
      hasValidPoint = true;
      const day = new Date(timestamp).toISOString().slice(0, 10);
      volumeByDay.set(day, (volumeByDay.get(day) ?? 0) + point.item_count);
    }
  }
  if (!hasValidPoint) return null;

  const end = new Date(now);
  end.setUTCHours(0, 0, 0, 0);
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - 6);
  const startDay = start.toISOString().slice(0, 10);
  const endDay = end.toISOString().slice(0, 10);
  return [...volumeByDay]
    .filter(([day]) => day >= startDay && day <= endDay)
    .reduce((total, [, units]) => total + units, 0);
}

/** Averages volume over distinct UTC dates that have a valid history point for one location. */
export function calculateAverageSoldPerDay(
  history: HistoryEntry[],
  location: string,
  quality = 1,
  windowDays = 7,
): AverageSoldPerDay {
  const volumeByDay = new Map<string, number>();
  for (const entry of history) {
    if (entry.location !== location || entry.quality !== quality) continue;
    for (const point of entry.data ?? []) {
      const timestamp = parseMarketTimestamp(point.timestamp);
      if (timestamp === null || !Number.isFinite(point.item_count) || point.item_count < 0) continue;
      const day = new Date(timestamp).toISOString().slice(0, 10);
      volumeByDay.set(day, (volumeByDay.get(day) ?? 0) + point.item_count);
    }
  }

  const days = volumeByDay.size;
  if (days === 0) return { average: null, days: 0, daysWithSales: 0, totalUnits: 0 };
  const total = [...volumeByDay.values()].reduce((sum, count) => sum + count, 0);
  // AODP can return eight UTC date buckets for a rolling seven-day request.
  // Keep only the newest requested buckets for coverage, without changing the
  // existing average or total-units calculation.
  const daysWithSales = [...volumeByDay.entries()]
    .sort(([left], [right]) => right.localeCompare(left))
    .slice(0, Math.max(0, Math.floor(windowDays)))
    .filter(([, count]) => count > 0).length;
  return { average: total / days, days, daysWithSales, totalUnits: total };
}

export function formatPriceAge(timestamp: string | undefined, locale: 'es' | 'en') {
  const updatedAt = parseMarketTimestamp(timestamp);
  if (updatedAt === null || updatedAt > Date.now() + 5 * 60_000) return locale === 'es' ? 'Sin datos' : 'No data';

  const elapsedMinutes = Math.max(0, Math.floor((Date.now() - updatedAt) / 60_000));
  if (elapsedMinutes < 1) return locale === 'es' ? 'hace menos de 1 min' : 'less than 1 min ago';
  if (elapsedMinutes < 60) return locale === 'es' ? `hace ${elapsedMinutes} min` : `${elapsedMinutes} min ago`;

  const elapsedHours = Math.floor(elapsedMinutes / 60);
  if (elapsedHours < 24) return locale === 'es' ? `hace ${elapsedHours} h` : `${elapsedHours} h ago`;

  const elapsedDays = Math.floor(elapsedHours / 24);
  return locale === 'es' ? `hace ${elapsedDays} d` : `${elapsedDays} d ago`;
}

/** Albion Data timestamps without an offset are UTC, not local browser time. */
export function parseMarketTimestamp(timestamp?: string): number | null {
  if (!timestamp || !timestamp.trim()) return null;
  const value = timestamp.trim();
  const hasTimezone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value);
  const parsed = new Date(hasTimezone ? value : `${value}Z`).getTime();
  return Number.isFinite(parsed) && parsed >= Date.UTC(2000, 0, 1) ? parsed : null;
}

export type PriceFreshness = 'fresh' | 'aging' | 'stale' | 'missing';

export function getPriceFreshness(timestamp?: string, now = Date.now()): PriceFreshness {
  const updatedAt = parseMarketTimestamp(timestamp);
  if (updatedAt === null || updatedAt > now + 5 * 60_000) return 'missing';
  const age = Math.max(0, now - updatedAt);
  if (age <= 15 * 60_000) return 'fresh';
  if (age <= GAME_CONSTANTS.marketData.staleAfterMinutes * 60_000) return 'aging';
  return 'stale';
}

export async function fetchHistoryPrices(
  itemIds: string[],
  server: Server,
  cities: string[],
  timeScale: number = 24,
  daysBack: number = 30,
  onRateLimitRetry?: (waitMilliseconds: number) => void,
): Promise<HistoryEntry[]> {
  if (itemIds.length === 0) return [];

  const endDate = new Date();
  const startDate = new Date(endDate.getTime() - Math.max(1, daysBack) * 24 * 60 * 60 * 1000);
  const toDateParam = (date: Date) => date.toISOString().slice(0, 10);
  const date = toDateParam(startDate);
  const endDateParam = toDateParam(endDate);
  const makeHistoryUrl = (ids: string[]) => {
    const query = new URLSearchParams({
      ids: ids.join(','),
      server,
      locations: cities.join(','),
      'time-scale': String(timeScale),
      date,
      end_date: endDateParam,
    });
    return `/api/proxy/history?${query.toString()}`;
  };
  const batches = splitIdsForUrl(itemIds, makeHistoryUrl);
  const result: HistoryEntry[] = [];
  for (const batch of batches) {
    result.push(...await fetchMarketJson<HistoryEntry[]>(makeHistoryUrl(batch), { onRateLimitRetry }));
  }
  return result;
}

/**
 * Recursively searches for the first array containing objects with material identifiers.
 */
type ApiMaterialCandidate = {
  count?: number | string;
  amount?: number | string;
} & (
  | { itemTypeId: string; uniqueName?: string }
  | { itemTypeId?: string; uniqueName: string }
);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object';
}

function isMaterialCandidate(value: unknown): value is ApiMaterialCandidate {
  if (!isRecord(value)) return false;
  return typeof value.itemTypeId === 'string' || typeof value.uniqueName === 'string';
}

function findMaterialArray(obj: unknown): ApiMaterialCandidate[] | null {
  if (!obj || typeof obj !== 'object') return null;

  // 1. If it's an array, check if it contains materials
  if (Array.isArray(obj)) {
    if (obj.length > 0 && isMaterialCandidate(obj[0])) {
      return obj;
    }
    // Deep search in children
    for (const item of obj) {
      const found = findMaterialArray(item);
      if (found) return found;
    }
  }

  // 2. If it's an object, check keys and deep search values
  // Prioritize known keys
  const prioritizedKeys = ['craftresource', 'craftResourceList', 'craftingrequirements', 'craftingRequirements'];
  const record = obj as Record<string, unknown>;
  for (const key of prioritizedKeys) {
    const found = findMaterialArray(record[key]);
    if (found) return found;
  }

  // Generic deep search for other keys
  for (const key in record) {
    if (prioritizedKeys.includes(key)) continue; // Already checked
    const found = findMaterialArray(record[key]);
    if (found) return found;
  }

  return null;
}

function findRecipeMaterials(data: unknown, itemId: string): ApiMaterialCandidate[] | null {
  if (!isRecord(data)) return findMaterialArray(data);

  const enchant = Number(normalizeId(itemId).match(/@([1-4])$/)?.[1] ?? 0);
  const enchantments = isRecord(data.enchantments) ? data.enchantments.enchantments : null;
  const selectedEnchantment = Array.isArray(enchantments)
    ? enchantments.find((entry) => isRecord(entry) && Number(entry.enchantmentLevel) === enchant)
    : null;
  const requirements = enchant > 0 && isRecord(selectedEnchantment)
    ? selectedEnchantment.craftingRequirements
    : data.craftingRequirements;

  if (isRecord(requirements) && Array.isArray(requirements.craftResourceList)) {
    return requirements.craftResourceList.filter(isMaterialCandidate);
  }

  return findMaterialArray(data);
}

function contextualizeMaterialId(craftedItemId: string, materialId: string) {
  const normalizedMaterialId = normalizeId(materialId);
  const isFavorToken = normalizedMaterialId.includes('ARTEFACT_TOKEN_FAVOR_');
  const isFactionArtifactAlias = /^T\d+_(METALBAR|LEATHER|PLANKS|FIBER|CLOTH)_(KEEPER|MORGANA|HELL|UNDEAD|AVALON|FEY|CRYSTAL)(?:_LEVEL\d+)?(?:@\d+)?$/.test(normalizedMaterialId);

  if (!isFavorToken && !isFactionArtifactAlias) return normalizedMaterialId;

  const tierMatch = normalizedMaterialId.match(/^T\d+/);
  const tierPrefix = tierMatch ? tierMatch[0] : 'T4';
  const craftedBaseId = normalizeId(craftedItemId).replace(/^T\d_/, '').replace(/@\d+$/, '');
  return normalizeId(`${tierPrefix}_ARTEFACT_${craftedBaseId}`);
}

export async function fetchItemMaterials(itemId: string) {
  let fallbackUsed = false;
  let materials: FallbackMaterial[] | null = null;
  const canonicalMaterials = getFallbackRecipe(itemId);
  
  try {
    const res = await fetch(`/api/proxy/recipe?itemId=${encodeURIComponent(itemId)}`);
    if (res.ok) {
      const data = await res.json();
      const apiMaterials = findRecipeMaterials(data, itemId);

      if (apiMaterials && Array.isArray(apiMaterials)) {
        materials = apiMaterials
          .filter(isMaterialCandidate)
          .map((m) => {
            const typeId = (m.itemTypeId || m.uniqueName)!;
            return {
              id: contextualizeMaterialId(itemId, typeId),
              quantity: Number(m.count) || Number(m.amount) || 1,
            };
          })
          .filter((m) => m.id && m.quantity > 0);

        if (materials.length === 0) materials = null;
      }
    }
  } catch (e) {
    console.error("Fetch materials error (API failed):", e);
  }

  if (!materials?.length && canonicalMaterials.length > 0) {
    fallbackUsed = true;
    materials = canonicalMaterials;
  } else if (!materials || materials.length === 0) {
    fallbackUsed = true;
    materials = canonicalMaterials;
  }

  if (fallbackUsed) console.info(`Using local recipe fallback for ${itemId}`);

  return materials;
}
