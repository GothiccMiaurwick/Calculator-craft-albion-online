'use client';

import { memo, startTransition, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import dynamic from 'next/dynamic';
import { ChevronDown, ChevronUp, Search, Settings2, AlertTriangle, RefreshCw, Trophy, Sparkles, Info } from 'lucide-react';
import { useApp } from '@/lib/AppContext';
import { fetchHistoryPrices, fetchPrices, formatPriceAge, type MarketPrice } from '@/lib/api';
import { getFallbackRecipe } from '@/lib/fallbacks';
import { CATEGORIES, CITIES, ENCHANTS, getItemImageUrl, normalizeId, TIERS, type Server } from '@/lib/items';
import { getCategoryName, getItemName, getSubcategoryName, getTreeItemName } from '@/lib/i18n';
import { getCraftingSpecBonus } from '@/lib/craftingSpecs';
import { makeMarketPriceKey, type MarketDestination, type ScopedMarketQuote, type ScopedMarketQuotes } from '@/lib/marketPriceKeys';
import { getResourceReturnRate } from '@/lib/gameConstants';
import { SPECS_DATA } from '@/lib/specsData';
import { formatNumber } from '@/lib/numberFormat';
import { readBrowserMarketSnapshot, writeBrowserMarketSnapshot } from '@/lib/browserMarketCache';
import { MarketRequestError } from '@/lib/marketRequest';
import type { HistoryEntry } from '@/lib/api';
import { calculateFinderRowValues, type FinderCalculationContext, type FinderCandidate, type FinderRow } from '@/lib/profitFinderCalculation';
import { calculateDailyPotential, compareVerifiedRowsFirst, hasFewSalesDays, historyReferencePresentation, historyResponseStatus, historyVerificationKey, isVerifiedFinderRow, soldDayPresentation, sortHistoryCandidates, verificationProgressText, type HistoryVerificationStatus } from '@/lib/profitFinderHistory';
import StyledSelect from './StyledSelect';
import styles from './ProfitFinder.module.css';

const FinderConfigPanel = dynamic(() => import('./FinderConfigPanel'));
const FinderExpandedRowDetail = dynamic(() => import('./FinderExpandedRowDetail'));

const PRICE_BATCH_SIZE = 80;
const HISTORY_BATCH_SIZE = 80;
const PRICE_REQUEST_CONCURRENCY = 2;
const PRICE_BATCH_DELAY_MS = 250;
const PRICE_QUOTE_COMMIT_BATCHES = 8;
const HISTORY_BATCH_DELAY_MS = 500;
const ROW_CALCULATION_SLICE_MS = 6;
const BLACK_MARKET = 'Black Market';

type ReturnLocation = 'bonus' | 'city' | 'hideout';
type SellDestination = 'royal' | 'blackMarket' | 'best';
type MaterialOrder = 'sell' | 'buy';
type SortBy = 'profit' | 'margin' | 'sold' | 'materials' | 'sale' | 'focus' | 'market' | 'potential';
type SortDirection = 'asc' | 'desc';
type LoadState = { active: boolean; phase: 'prices' | 'history'; retrying: boolean; done: number; total: number; failures: number; rateLimitFailures: number; emptyQuoteCount: number; hasCachedData: boolean; lastSuccessAt: number | null };
type WorkerRowMessage = { itemId: string; values: Omit<FinderRow, 'candidate'> };
type HistoryCandidate = { server: Server; itemId: string; city: string; quality: number; profit: number };
type HistoryRequest = HistoryCandidate & { key: string };
type WorkerMessage = { type: 'ready' } | { type: 'view'; viewId: number; rows: WorkerRowMessage[]; rowCount: number; hiddenRowCount: number; profitableCount: number; pendingChanges: number; startIndex: number; expandedRowIndex: number; topRow: WorkerRowMessage | null } | { type: 'history-candidates'; candidates: HistoryCandidate[] } | { type: 'done'; jobId: string; calculatedCount?: number } | { type: 'error'; jobId: string; message: string };
type WorkerJob = { candidates: FinderCandidate[]; candidateById: Map<string, FinderCandidate>; onDone: () => void; onError: () => void };
type WorkerViewState = { ready: boolean; rows: FinderRow[]; rowCount: number; hiddenRowCount: number; profitableCount: number; pendingChanges: number; startIndex: number; expandedRowIndex: number; topRow: FinderRow | null };

type FinderDataDelta = {
  quotes?: ScopedMarketQuotes;
  buyOrders?: Record<string, { value: number; updatedAt: string }>;
  history?: HistoryEntry[];
  removedQuotes?: string[];
  unavailableAdded?: string[];
  unavailableRemoved?: string[];
};

function postFinderDataDelta(worker: Worker | null, initialized: boolean, delta: FinderDataDelta) {
  if (!worker || !initialized) return;
  const quoteItemIds: string[] = [];
  const quoteCities: string[] = [];
  const quoteTimestamps: string[] = [];
  const quoteSources: string[] = [];
  const itemIndexes = new Map<string, number>();
  const cityIndexes = new Map<string, number>();
  const timestampIndexes = new Map<string, number>();
  const sourceIndexes = new Map<string, number>();
  const quotes = Object.values(delta.quotes ?? {}).map(({ market, city, quality, itemId, value, updatedAt, side, source }) => {
    const addIndex = (value: string, values: string[], indexes: Map<string, number>) => {
      let index = indexes.get(value);
      if (index === undefined) {
        index = values.length;
        values.push(value);
        indexes.set(value, index);
      }
      return index;
    };
    return [
      market === 'royal' ? 0 : 1,
      addIndex(city, quoteCities, cityIndexes),
      quality,
      addIndex(itemId, quoteItemIds, itemIndexes),
      value,
      addIndex(updatedAt, quoteTimestamps, timestampIndexes),
      side === 'sell' ? 0 : 1,
      source ? addIndex(source, quoteSources, sourceIndexes) : -1,
    ] as const;
  });
  const buyOrders = Object.entries(delta.buyOrders ?? {}).map(([key, quote]) => {
    const [itemId, city, quality] = JSON.parse(key) as [string, string, number];
    return [itemId, city, quality, quote.value, quote.updatedAt] as const;
  });
  if (!quotes.length && !buyOrders.length && !delta.history?.length && !delta.removedQuotes?.length && !delta.unavailableAdded?.length && !delta.unavailableRemoved?.length) return;
  worker.postMessage({ type: 'data-delta', ...delta, quotes, quoteItemIds, quoteCities, quoteTimestamps, quoteSources, buyOrders });
}

function chunk<T>(values: T[], size: number) {
  const chunks: T[][] = [];
  for (let index = 0; index < values.length; index += size) chunks.push(values.slice(index, index + size));
  return chunks;
}

function makePriorityRefreshKey(server: Server, refreshToken: number, itemIds: string[]) {
  let fingerprint = 2166136261;
  for (const id of itemIds) {
    for (let index = 0; index < id.length; index += 1) {
      fingerprint ^= id.charCodeAt(index);
      fingerprint = Math.imul(fingerprint, 16777619);
    }
    fingerprint ^= 0xff;
    fingerprint = Math.imul(fingerprint, 16777619);
  }
  return `${server}:${refreshToken}:${itemIds.length}:${fingerprint >>> 0}`;
}

function searchNormalize(value: string) {
  return value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

function maxSpecLevels() {
  const result: Record<string, number> = {};
  for (const category of SPECS_DATA) {
    for (const subcategory of category.subcategories) {
      result[subcategory.general.name] = 100;
      for (const item of subcategory.items) result[item.name] = 100;
    }
  }
  return result;
}

function priceKey(itemId: string, market: MarketDestination, city: string, quality: number, server: Server) {
  return makeMarketPriceKey(server, market, city, quality, itemId);
}

function mergeHistory(previous: Record<string, HistoryEntry[]>, entries: HistoryEntry[], server: Server) {
  const next = { ...previous };
  for (const entry of entries) {
    const key = `${server}::${entry.item_id}::${entry.location}::${entry.quality}`;
    const existing = next[key]?.[0];
    const points = new Map<string, HistoryEntry['data'][number]>();
    for (const point of [...(existing?.data ?? []), ...(entry.data ?? [])]) points.set(point.timestamp, point);
    next[key] = [{ ...entry, data: [...points.values()].sort((a, b) => a.timestamp.localeCompare(b.timestamp)) }];
  }
  return next;
}

function convertPriceRows(rows: MarketPrice[], server: Server) {
  const quotes: ScopedMarketQuotes = {};
  const buyOrders: Record<string, { value: number; updatedAt: string }> = {};
  const clearedQuoteKeys: string[] = [];
  for (const row of rows) {
    if (row.quality < 1 || row.quality > 5) continue;
    if (CITIES.includes(row.city) && row.buy_price_max > 0) {
      buyOrders[JSON.stringify([row.item_id, row.city, row.quality])] = { value: row.buy_price_max, updatedAt: row.buy_price_max_date };
    }
    if (row.city === BLACK_MARKET) {
      const key = priceKey(row.item_id, 'blackMarket', BLACK_MARKET, row.quality, server);
      if (row.buy_price_max > 0) {
        const quote: ScopedMarketQuote = {
          server, market: 'blackMarket', city: BLACK_MARKET, quality: row.quality,
          itemId: row.item_id, value: row.buy_price_max, updatedAt: row.buy_price_max_date, side: 'buy',
        };
        quotes[key] = quote;
      } else clearedQuoteKeys.push(key);
    } else if (CITIES.includes(row.city)) {
      const key = priceKey(row.item_id, 'royal', row.city, row.quality, server);
      if (row.sell_price_min > 0) {
        const quote: ScopedMarketQuote = {
          server, market: 'royal', city: row.city, quality: row.quality,
          itemId: row.item_id, value: row.sell_price_min, updatedAt: row.sell_price_min_date, side: 'sell',
        };
        quotes[key] = quote;
      } else clearedQuoteKeys.push(key);
    }
  }
  return { quotes, buyOrders, clearedQuoteKeys };
}

function friendlyMissingMaterial(id: string, locale: 'es' | 'en') {
  const normalized = normalizeId(id).replace(/^T\d+_/, '').replace(/@\d+$/, '').replace(/_LEVEL\d+$/, '');
  return locale === 'es' ? normalized.replaceAll('_', ' ').toLowerCase() : normalized.replaceAll('_', ' ').toLowerCase();
}

type FinderTableRowProps = {
  row: FinderRow;
  style?: CSSProperties;
  locale: 'es' | 'en';
  showDailyPotential: boolean;
  expanded: boolean;
  loadActive: boolean;
  historyStatus?: HistoryVerificationStatus;
  selectedReturnRate: number;
  onToggle: (itemId: string) => void;
  onOpenCalculator: (row: FinderRow) => void;
};

const FinderTableRow = memo(function FinderTableRow({
  row,
  style,
  locale,
  showDailyPotential,
  expanded,
  loadActive,
  historyStatus,
  selectedReturnRate,
  onToggle,
  onOpenCalculator,
}: FinderTableRowProps) {
  const itemId = row.candidate.item.id;
  const stale = row.quoteFreshness === 'stale';
  const isUseful = row.complete && row.salePrice !== null && row.salePrice > 0;
  const dailyPotential = calculateDailyPotential(row.profit, row.soldUnitsInWindow, row.salesWindowDays);
  const referencePresentation = historyReferencePresentation(historyStatus, row.priceWarning?.kind);
  const soldPresentation = soldDayPresentation(row.soldPerDay, historyStatus);
  const missingTitle = `${locale === 'es' ? 'Faltan precios: ' : 'Missing prices: '}${row.missingMaterials.map((id) => friendlyMissingMaterial(id, locale)).join(', ') || (locale === 'es' ? 'materiales sin cotizar' : 'unquoted materials')}`;
  const priceWarningTitle = row.priceWarning?.kind === 'atypical'
    ? (locale === 'es'
      ? `Precio atípico: ${formatNumber(row.priceWarning.quotePrice)} · referencia ${row.priceWarning.reference === 'history' ? 'media ponderada de 40 días' : 'mediana de otras ciudades'} ${formatNumber(row.priceWarning.referencePrice)} · ${formatNumber(row.priceWarning.ratio, { maximumFractionDigits: 1 })}× · ${row.priceWarning.city} · calidad ${row.priceWarning.quality}`
      : `Atypical price: ${formatNumber(row.priceWarning.quotePrice)} · reference ${row.priceWarning.reference === 'history' ? '40-day weighted average' : 'other-city median'} ${formatNumber(row.priceWarning.referencePrice)} · ${formatNumber(row.priceWarning.ratio, { maximumFractionDigits: 1 })}× · ${row.priceWarning.city} · quality ${row.priceWarning.quality}`)
    : locale === 'es' ? 'Sin referencia: faltan historial de 40 días y cotizaciones frescas de otras ciudades.' : 'No reference: 40-day history and fresh quotes from other cities are unavailable.';

  return <div className={styles.rowWrap} style={style}>
    <button className={`${styles.tableRow}${showDailyPotential ? ` ${styles.withPotential}` : ''}`} onClick={() => onToggle(itemId)} aria-expanded={expanded}>
      <span className={styles.itemCell}>
        <img src={getItemImageUrl(itemId)} alt="" loading="lazy" width={64} height={64} />
        <span>
          <strong>{row.candidate.treeName}</strong>
          <small><b>T{row.candidate.tier}.{row.candidate.enchant}</b>{row.saleCity || '—'}</small>
          <span className={styles.rowBadges}>
            {isVerifiedFinderRow(row) && <span className={styles.rowVerified} title={locale === 'es' ? 'Precios completos, historial con ventas en al menos 3 días y sin precio atípico.' : 'Complete prices, sales on at least 3 history days and no atypical price.'}>{locale === 'es' ? 'Verificado' : 'Verified'}</span>}
            {hasFewSalesDays(row) && <span className={styles.rowFewSales} title={locale === 'es' ? `Cumple el promedio mínimo de ventas, pero solo hubo ventas en ${row.soldDaysWithSales} de ${row.salesWindowDays} días.` : `Meets the minimum average, but sales occurred on only ${row.soldDaysWithSales} of ${row.salesWindowDays} days.`}>{locale === 'es' ? 'Pocas ventas' : 'Few sales'}</span>}
            {!row.complete && <span className={styles.rowWarning} title={missingTitle} aria-label={locale === 'es' ? 'Faltan precios' : 'Missing prices'}><AlertTriangle size={12} />{locale === 'es' ? 'Faltan precios' : 'Missing prices'}</span>}
            {row.partialQuality && <span className={styles.rowPartial} title={locale === 'es' ? 'Estimado con calidades parciales' : 'Estimated with partial qualities'} aria-label={locale === 'es' ? 'Estimado con calidades parciales' : 'Estimated with partial qualities'}><Sparkles size={12} />{locale === 'es' ? 'Estimado parcial' : 'Partial estimate'}</span>}
            {row.priceWarning?.kind === 'atypical' && <span className={styles.rowAnomaly} title={priceWarningTitle} aria-label={locale === 'es' ? 'Precio atípico' : 'Atypical price'}>{locale === 'es' ? 'Precio atípico' : 'Atypical price'}</span>}
            {referencePresentation === 'verifying' && <span className={styles.rowVerifying} role="status">{locale === 'es' ? 'Verificando…' : 'Verifying…'}</span>}
            {referencePresentation === 'unreferenced' && <span className={styles.rowUnreferenced} title={priceWarningTitle} aria-label={locale === 'es' ? 'Sin referencia' : 'No reference'}>{locale === 'es' ? 'Sin referencia' : 'No reference'}</span>}
          </span>
        </span>
      </span>
      <span className={`${styles.profitCell} ${row.profit > 0 && row.complete ? styles.positive : row.complete && row.profit < 0 ? styles.negative : ''}`}>
        <strong>{isUseful ? `${row.profit > 0 ? '+' : ''}${formatNumber(row.profit)}` : '—'}</strong>
        <small>{isUseful ? `${formatNumber(row.margin, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%` : ''}</small>
      </span>
      {showDailyPotential && <span className={styles.potentialCell} title={dailyPotential === null
        ? (locale === 'es' ? 'Estimación no disponible hasta tener historial.' : 'Estimate unavailable until history is available.')
        : `${formatNumber(dailyPotential)} · ${locale === 'es' ? `Estimación conservadora con las ${row.salesWindowDays} fechas más recientes del historial; beneficio por crafteo × min(unidades totales ÷ ${row.salesWindowDays}, 10).` : `Conservative estimate using the ${row.salesWindowDays} most recent history dates; profit per craft × min(total units ÷ ${row.salesWindowDays}, 10).`} ${row.saleCity || '—'} · ${formatNumber(row.soldTotalUnits)} ${locale === 'es' ? 'unidades totales' : 'total units'} · ${row.soldDaysWithSales}/${row.salesWindowDays} ${locale === 'es' ? 'días con ventas' : 'days with sales'}`}><strong>{dailyPotential === null ? '—' : formatNumber(dailyPotential)}</strong><small>{locale === 'es' ? 'estimado' : 'estimated'}</small></span>}
      <span className={styles.materialCell}><strong>{row.complete ? formatNumber(row.materialCost) : '—'}</strong><small>{row.materialUpdatedAt ? formatPriceAge(row.materialUpdatedAt, locale) : (locale === 'es' ? 'Sin datos' : 'No data')}</small></span>
      <span className={styles.saleCell}><strong>{row.salePrice ? formatNumber(row.salePrice) : '—'}</strong><small className={stale ? styles.staleText : ''}>{row.saleUpdatedAt ? formatPriceAge(row.saleUpdatedAt, locale) : (locale === 'es' ? 'Sin datos' : 'No data')}</small></span>
      <span className={styles.soldCell} title={row.soldPerDay !== null
        ? `${locale === 'es' ? `Últimas ${row.salesWindowDays} fechas del historial` : `Last ${row.salesWindowDays} history dates`} · ${row.saleCity || '—'} · ${formatNumber(row.soldTotalUnits)} ${locale === 'es' ? 'unidades totales' : 'total units'} · ${row.soldDaysWithSales}/${row.salesWindowDays} ${locale === 'es' ? 'días con ventas' : 'days with sales'}`
        : soldPresentation === 'verifying' || (isUseful && row.profit > 0 && loadActive)
          ? (locale === 'es' ? `Cargando historial de ${row.saleCity || 'la ciudad de venta'}` : `Loading history for ${row.saleCity || 'sale city'}`)
          : (locale === 'es' ? `Sin historial para ${row.saleCity || 'la ciudad de venta'}; se mantiene visible con el filtro mínimo` : `No history for ${row.saleCity || 'sale city'}; kept visible with the minimum filter`)}
      >{row.soldPerDay === null
        ? soldPresentation === 'verifying' || (isUseful && row.profit > 0 && loadActive)
          ? (locale === 'es' ? 'Verificando…' : 'Verifying…')
          : '—'
        : formatNumber(row.soldPerDay, { maximumFractionDigits: 1 })}<small>{row.soldPerDay !== null ? `${row.soldDaysWithSales} ${locale === 'es' ? 'de' : 'of'} ${row.salesWindowDays} ${locale === 'es' ? 'días' : 'days'}` : ''}</small></span>
      <span className={styles.marketCell}>{row.market ? <b className={row.market === 'blackMarket' ? styles.bmBadge : styles.royalBadge}>{row.market === 'blackMarket' ? 'BM' : 'RY'}</b> : '—'}</span>
      <span className={styles.focusCell}>{formatNumber(row.focusCost, { maximumFractionDigits: 0 })}</span>
    </button>
    {expanded && <FinderExpandedRowDetail row={row} locale={locale} selectedReturnRate={selectedReturnRate} onOpenCalculator={() => onOpenCalculator(row)} />}
  </div>;
});

function formatElapsed(timestamp: number | null, locale: 'es' | 'en') {
  if (!timestamp) return locale === 'es' ? 'Sin consulta' : 'Not checked';
  const minutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60_000));
  if (minutes < 1) return locale === 'es' ? 'hace menos de 1 min' : 'less than 1 min ago';
  if (minutes < 60) return locale === 'es' ? `hace ${minutes} min` : `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return locale === 'es' ? `hace ${hours} h` : `${hours} h ago`;
}

export default function ProfitFinder() {
  const {
    hasHydratedStorage, server, setServer, resources, artifactPrices, specs, itemOverrides,
    allManualSellPrices, marketQuotes, selectedItem, setSelectedItem, setSelectedTreeItem, setCurrentView,
    calculatorPreferences,
  } = useApp();
  const locale = calculatorPreferences.locale;
  const [calculationNow, setCalculationNow] = useState(0);
  useEffect(() => { setCalculationNow(Date.now()); }, []);
  const [liveQuotes, setLiveQuotes] = useState<ScopedMarketQuotes>({});
  const [unavailableQuotes, setUnavailableQuotes] = useState<Set<string>>(() => new Set());
  const [buyOrderQuotes, setBuyOrderQuotes] = useState<Record<string, { value: number; updatedAt: string }>>({});
  const [history, setHistory] = useState<Record<string, HistoryEntry[]>>({});
  const [loadState, setLoadState] = useState<LoadState>({ active: false, phase: 'prices', retrying: false, done: 0, total: 0, failures: 0, rateLimitFailures: 0, emptyQuoteCount: 0, hasCachedData: false, lastSuccessAt: null });
  const pendingLoadUpdates = useRef<Array<(state: LoadState) => LoadState>>([]);
  const loadStateTimer = useRef<number | null>(null);
  const flushLoadState = useCallback(() => {
    loadStateTimer.current = null;
    const updates = pendingLoadUpdates.current.splice(0);
    if (!updates.length) return;
    setLoadState((state) => updates.reduce((current, update) => update(current), state));
  }, []);
  const updateLoadState = useCallback((update: (state: LoadState) => LoadState, immediate = false) => {
    pendingLoadUpdates.current.push(update);
    if (immediate) {
      if (loadStateTimer.current !== null) window.clearTimeout(loadStateTimer.current);
      flushLoadState();
    } else if (loadStateTimer.current === null) {
      loadStateTimer.current = window.setTimeout(flushLoadState, 275);
    }
  }, [flushLoadState]);
  const [backgroundRecalcVersion, setBackgroundRecalcVersion] = useState(0);
  const [refreshToken, setRefreshToken] = useState(0);
  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [tierFilter, setTierFilter] = useState('all');
  const [enchantFilter, setEnchantFilter] = useState('all');
  const [specializedOnly, setSpecializedOnly] = useState(false);
  const [expandedConfig, setExpandedConfig] = useState(false);
  const [expandedBest, setExpandedBest] = useState(false);
  const [expandedRowId, setExpandedRowId] = useState<string | null>(null);
  const [returnLocation, setReturnLocation] = useState<ReturnLocation>(calculatorPreferences.returnRateMode === 'hideout' ? 'hideout' : 'bonus');
  const [dailyBonus, setDailyBonus] = useState(calculatorPreferences.dailyBonus);
  const [useFocus, setUseFocus] = useState(calculatorPreferences.useFocus);
  const [premium, setPremium] = useState(calculatorPreferences.usePremium);
  const [specsSource, setSpecsSource] = useState<'max' | 'mine'>('mine');
  const [materialOrder, setMaterialOrder] = useState<MaterialOrder>('sell');
  const [materialCityMode, setMaterialCityMode] = useState<'cheapest' | 'specific'>('cheapest');
  const [materialCity, setMaterialCity] = useState(CITIES[0]);
  const [sellDestination, setSellDestination] = useState<SellDestination>('best');
  const [quality, setQuality] = useState<number | 'expected'>(1);
  const [maxAgeDays, setMaxAgeDays] = useState(40);
  const [soldWindowDays, setSoldWindowDays] = useState(7);
  const [minimumSold, setMinimumSold] = useState(0);
  const [onlyVerified, setOnlyVerified] = useState(true);
  const [showDailyPotential, setShowDailyPotential] = useState(false);
  const [sortBy, setSortBy] = useState<SortBy>('profit');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');
  const [quantity, setQuantity] = useState(1);
  const [limit, setLimit] = useState(500);
  const [scrollTop, setScrollTop] = useState(0);
  const latestScrollTop = useRef(0);
  const scrollFrame = useRef<number | null>(null);
  const lastListInteractionAt = useRef(0);
  const autoApplyListTimer = useRef<number | null>(null);
  const [viewportHeight, setViewportHeight] = useState(700);
  const tableScroller = useRef<HTMLDivElement>(null);
  const historyRequested = useRef(new Set<string>());
  const failedHistoryRequests = useRef(new Set<string>());
  const historyQueue = useRef(new Map<string, HistoryRequest>());
  const historyCandidateCollectionReadyRef = useRef(false);
  const priceLoadActiveRef = useRef(false);
  const historyRequestInFlightRef = useRef(false);
  const [pricesReady, setPricesReady] = useState(false);
  const [candidates, setCandidates] = useState<FinderCandidate[]>([]);
  const [allMaterialIds, setAllMaterialIds] = useState<string[]>([]);
  const [candidatesReady, setCandidatesReady] = useState(false);
  const [calculationContextVersion, setCalculationContextVersion] = useState(0);
  const [priorityRows, setPriorityRows] = useState<FinderRow[]>([]);
  const [priorityRowsReady, setPriorityRowsReady] = useState(false);
  const [backgroundRows, setBackgroundRows] = useState<FinderRow[]>([]);
  const [historyCandidateCollectionReady, setHistoryCandidateCollectionReady] = useState(false);
  const [workerUiReady, setWorkerUiReady] = useState(false);
  const [workerView, setWorkerView] = useState<WorkerViewState>({ ready: false, rows: [], rowCount: 0, hiddenRowCount: 0, profitableCount: 0, pendingChanges: 0, startIndex: 0, expandedRowIndex: -1, topRow: null });
  const workerViewTimer = useRef<number | null>(null);
  const pendingWorkerView = useRef<WorkerViewState | null>(null);
  const lastWorkerViewAt = useRef(0);
  const loadActiveRef = useRef(loadState.active);
  useEffect(() => {
    loadActiveRef.current = loadState.active;
    if (loadState.active) lastListInteractionAt.current = Date.now();
  }, [loadState.active]);


  const [historyCandidates, setHistoryCandidates] = useState<HistoryCandidate[]>([]);
  const [historyVerification, setHistoryVerification] = useState<Record<string, HistoryVerificationStatus>>({});
  const historyRef = useRef(history);
  const historyWindowRef = useRef(soldWindowDays);
  useEffect(() => { historyRef.current = history; }, [history]);
  useEffect(() => { historyWindowRef.current = soldWindowDays; }, [soldWindowDays]);
  const pendingHistoryCandidates = useRef(new Map<string, HistoryCandidate>());
  const historyCandidateTimer = useRef<number | null>(null);
  const flushHistoryCandidates = useCallback(() => {
    historyCandidateTimer.current = null;
    const incoming = [...pendingHistoryCandidates.current.values()];
    pendingHistoryCandidates.current.clear();
    if (!incoming.length) return;
    setHistoryCandidates((previous) => {
      const byKey = new Map(previous.map((candidate) => [`${candidate.server}::${candidate.itemId}::${candidate.city}::${candidate.quality}`, candidate]));
      for (const candidate of incoming) {
        const key = `${candidate.server}::${candidate.itemId}::${candidate.city}::${candidate.quality}`;
        const previousCandidate = byKey.get(key);
        if (!previousCandidate || candidate.profit > previousCandidate.profit) byKey.set(key, candidate);
      }
      return sortHistoryCandidates([...byKey.values()]);
    });
  }, []);
  const calculationWorker = useRef<Worker | null>(null);
  const workerJobs = useRef(new Map<string, WorkerJob>());
  const initializedWorker = useRef<Worker | null>(null);
  const workerContextSnapshot = useRef<FinderCalculationContext | null>(null);
  const candidateByIdRef = useRef(new Map<string, FinderCandidate>());
  const nextWorkerJobId = useRef(0);
  const latestWorkerViewId = useRef(0);

  useEffect(() => {
    if (typeof Worker === 'undefined') return;
    const worker = new Worker(new URL('../workers/profitFinder.worker.ts', import.meta.url), { type: 'module' });
    const jobs = workerJobs.current;
    calculationWorker.current = worker;
    const applyListUpdates = () => worker.postMessage({ type: 'apply-view-updates' });
    window.addEventListener('profit-finder-apply-list-updates', applyListUpdates);
    worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
      const message = event.data;
      if (message.type === 'ready') {
        setWorkerUiReady(true);
        return;
      }
      if (message.type === 'history-candidates') {
        const pendingKeys = message.candidates.map((candidate) => historyVerificationKey(candidate.server, candidate.itemId, candidate.city, candidate.quality, historyWindowRef.current));
        setHistoryVerification((previous) => {
          const next = { ...previous };
          for (const key of pendingKeys) if (next[key] !== 'verified') next[key] = 'pending';
          return next;
        });
        for (const candidate of message.candidates) {
          const key = `${candidate.server}::${candidate.itemId}::${candidate.city}::${candidate.quality}`;
          const requestKey = historyVerificationKey(candidate.server, candidate.itemId, candidate.city, candidate.quality, historyWindowRef.current);
          const queued = historyQueue.current.get(requestKey);
          if (!historyRef.current[key]?.length && !historyRequested.current.has(requestKey) && !failedHistoryRequests.current.has(requestKey)
            && (!queued || candidate.profit > queued.profit)) {
            historyQueue.current.set(requestKey, { ...candidate, key: requestKey });
          }
          const previous = pendingHistoryCandidates.current.get(key);
          if (!previous || candidate.profit > previous.profit) pendingHistoryCandidates.current.set(key, candidate);
        }
        if (pendingHistoryCandidates.current.size && historyCandidateTimer.current === null) {
          historyCandidateTimer.current = window.setTimeout(flushHistoryCandidates, 275);
        }
        return;
      }
      if (message.type === 'view') {
        if (message.viewId < latestWorkerViewId.current) return;
        if (autoApplyListTimer.current !== null) window.clearTimeout(autoApplyListTimer.current);
        autoApplyListTimer.current = null;
        if (loadActiveRef.current && message.pendingChanges > 0) {
          const waitMs = Math.max(0, 10_000 - (Date.now() - lastListInteractionAt.current));
          const applyWhenIdleAtTop = () => {
            autoApplyListTimer.current = null;
            if (latestScrollTop.current > 1) return;
            const remainingIdle = 10_000 - (Date.now() - lastListInteractionAt.current);
            if (remainingIdle > 0) {
              autoApplyListTimer.current = window.setTimeout(applyWhenIdleAtTop, remainingIdle);
              return;
            }
            worker.postMessage({ type: 'apply-view-updates' });
          };
          autoApplyListTimer.current = window.setTimeout(applyWhenIdleAtTop, waitMs);
        }
        const restoreRow = ({ itemId, values }: WorkerRowMessage) => {
          const candidate = candidateByIdRef.current.get(itemId);
          return candidate ? { candidate, ...values } : null;
        };
        const topRow = message.topRow ? restoreRow(message.topRow) : null;
        const nextWorkerView: WorkerViewState = {
          ready: true,
          rows: message.rows.flatMap((row) => {
            const restored = restoreRow(row);
            return restored ? [restored] : [];
          }),
          rowCount: message.rowCount,
          hiddenRowCount: message.hiddenRowCount,
          profitableCount: message.profitableCount,
          pendingChanges: message.pendingChanges,
          startIndex: message.startIndex,
          expandedRowIndex: message.expandedRowIndex,
          topRow,
        };
        pendingWorkerView.current = nextWorkerView;
        const applyPendingWorkerView = () => {
          workerViewTimer.current = null;
          const pending = pendingWorkerView.current;
          pendingWorkerView.current = null;
          if (!pending) return;
          lastWorkerViewAt.current = performance.now();
          setWorkerView(pending);
        };
        const elapsedSinceView = performance.now() - lastWorkerViewAt.current;
        if (!loadActiveRef.current || elapsedSinceView >= 1000) {
          if (workerViewTimer.current !== null) window.clearTimeout(workerViewTimer.current);
          applyPendingWorkerView();
        } else if (workerViewTimer.current === null) {
          workerViewTimer.current = window.setTimeout(applyPendingWorkerView, Math.ceil(1000 - elapsedSinceView));
        }
        return;
      }
      const job = jobs.get(message.jobId);
      if (!job) return;
      jobs.delete(message.jobId);
      if (message.type === 'done') job.onDone();
      else job.onError();
    };
    worker.onerror = (event) => {
      setWorkerUiReady(false);
      initializedWorker.current = null;
      for (const [jobId, job] of jobs) {
        worker.postMessage({ type: 'cancel', jobId });
        jobs.delete(jobId);
        job.onError();
      }
      event.preventDefault();
    };
    return () => {
      window.removeEventListener('profit-finder-apply-list-updates', applyListUpdates);
      if (autoApplyListTimer.current !== null) window.clearTimeout(autoApplyListTimer.current);
      autoApplyListTimer.current = null;
      if (workerViewTimer.current !== null) window.clearTimeout(workerViewTimer.current);
      workerViewTimer.current = null;
      pendingWorkerView.current = null;
      worker.terminate();
      calculationWorker.current = null;
      initializedWorker.current = null;
      workerContextSnapshot.current = null;
      jobs.clear();
    };
  }, [flushHistoryCandidates]);

  useEffect(() => () => {
    if (scrollFrame.current !== null) window.cancelAnimationFrame(scrollFrame.current);
  }, []);

  useEffect(() => () => {
    if (loadStateTimer.current !== null) window.clearTimeout(loadStateTimer.current);
    if (historyCandidateTimer.current !== null) window.clearTimeout(historyCandidateTimer.current);
    pendingLoadUpdates.current = [];
    pendingHistoryCandidates.current.clear();
  }, []);

  useEffect(() => {
    let isCancelled = false;
    let timer: number | undefined;
    const result: FinderCandidate[] = [];
    const materialIds = new Set<string>();
    setCandidatesReady(false);

    function* generateCandidates() {
      for (const category of CATEGORIES) {
        const categoryName = getCategoryName(category, locale);
        for (const subcategory of category.subcategories) {
          const subcategoryName = getSubcategoryName(subcategory, locale);
          for (const treeItem of subcategory.items) {
            const treeName = getTreeItemName(treeItem, locale);
            for (const tier of TIERS) {
              for (const enchant of ENCHANTS) {
                const item = treeItem.tiers[tier]?.[enchant];
                if (!item) continue;
                for (const material of getFallbackRecipe(item.id)) materialIds.add(material.id);
                yield {
                  item,
                  treeItem,
                  tier,
                  enchant,
                  categoryId: category.id,
                  subcategoryId: subcategory.id,
                  categoryName,
                  subcategoryName,
                  treeName,
                  searchText: searchNormalize(`${treeName} ${getItemName(item, locale)} ${item.id} ${categoryName} ${subcategoryName}`),
                } satisfies FinderCandidate;
              }
            }
          }
        }
      }
    }

    const iterator = generateCandidates();
    const processChunk = () => {
      if (isCancelled) return;
      const deadline = performance.now() + ROW_CALCULATION_SLICE_MS;
      let next = iterator.next();
      while (!next.done) {
        result.push(next.value);
        if (performance.now() >= deadline) break;
        next = iterator.next();
      }
      if (next.done) {
        setCandidates(result);
        setAllMaterialIds(Array.from(materialIds));
        setCandidatesReady(true);
      } else {
        timer = window.setTimeout(processChunk, 0);
      }
    };

    processChunk();
    return () => {
      isCancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [locale]);

  useEffect(() => {
    if (!candidatesReady) return;
    candidateByIdRef.current = new Map(candidates.map((candidate) => [candidate.item.id, candidate]));
  }, [candidates, candidatesReady]);

  const maximumSpecs = useMemo(() => maxSpecLevels(), []);
  const activeSpecs = specsSource === 'max' ? maximumSpecs : specs;
  const selectedReturnRate = useMemo(() => getResourceReturnRate({
    location: returnLocation === 'bonus' ? 'cityBonus' : returnLocation,
    hideoutQuality: calculatorPreferences.hideoutQuality,
    hideoutPower: calculatorPreferences.hideoutPower,
    useFocus,
    dailyBonus,
  }), [returnLocation, calculatorPreferences.hideoutQuality, calculatorPreferences.hideoutPower, useFocus, dailyBonus]);

  const itemIds = useMemo(() => candidates.map(({ item }) => item.id), [candidates]);
  const priceRequestIds = useMemo(() => Array.from(new Set([...itemIds, ...allMaterialIds])), [itemIds, allMaterialIds]);

  useEffect(() => {
    if (!hasHydratedStorage || !candidatesReady) return;
    let isCancelled = false;
    const selectedCandidate = candidates.find(({ item }) => item.id === selectedItem?.id);
    const priorityCandidates = selectedCandidate
      ? candidates.filter((candidate) => candidate.tier === selectedCandidate.tier && candidate.enchant === selectedCandidate.enchant)
      : candidates.slice(0, 80);
    const priorityIds = new Set(priorityCandidates.flatMap(({ item }) => [item.id, ...getFallbackRecipe(item.id).map((material) => material.id)]));
    const priorityPriceIds = priceRequestIds.filter((id) => priorityIds.has(id));
    const backgroundPriceIds = priceRequestIds.filter((id) => !priorityIds.has(id));
    const priceJobs: Array<() => Promise<void>> = [];
    let pendingQuotes: ReturnType<typeof convertPriceRows>['quotes'] = {};
    let pendingBuyOrders: ReturnType<typeof convertPriceRows>['buyOrders'] = {};
    let pendingClearedQuoteKeys: string[] = [];
    let pendingQuoteBatches = 0;
    const commitPendingQuotes = () => {
      if (pendingQuoteBatches === 0) return;
      const quoteBatch = pendingQuotes;
      const buyOrderBatch = pendingBuyOrders;
      const clearedKeys = pendingClearedQuoteKeys;
      pendingQuotes = {};
      pendingBuyOrders = {};
      pendingClearedQuoteKeys = [];
      pendingQuoteBatches = 0;
      const workerReady = calculationWorker.current !== null && initializedWorker.current === calculationWorker.current;
      if (!workerReady) {
        setUnavailableQuotes((previous) => {
          const next = new Set(previous);
          for (const key of clearedKeys) next.add(key);
          for (const key of Object.keys(quoteBatch)) next.delete(key);
          return next;
        });
        if (clearedKeys.length || Object.keys(quoteBatch).length) setLiveQuotes((previous) => {
          const next = { ...previous };
          for (const key of clearedKeys) delete next[key];
          return { ...next, ...quoteBatch };
        });
        if (Object.keys(buyOrderBatch).length) setBuyOrderQuotes((previous) => ({ ...previous, ...buyOrderBatch }));
      }
    };
    for (const batch of [...chunk(priorityPriceIds, PRICE_BATCH_SIZE), ...chunk(backgroundPriceIds, PRICE_BATCH_SIZE)]) {
      priceJobs.push(async () => {
        const rows = await fetchPrices(batch, server, [...CITIES, BLACK_MARKET], () => {
          if (!isCancelled) updateLoadState((previous) => ({ ...previous, retrying: true }));
        });
        if (!rows.length && !isCancelled) {
          updateLoadState((previous) => ({ ...previous, emptyQuoteCount: previous.emptyQuoteCount + batch.length }));
        }
        if (rows.length) updateLoadState((previous) => previous.hasCachedData ? previous : ({ ...previous, hasCachedData: true }));
        try { await writeBrowserMarketSnapshot(server, rows, []); } catch { /* storage quota must not discard a successful network result */ }
        if (isCancelled) return;
        const received = convertPriceRows(rows, server);
        postFinderDataDelta(calculationWorker.current, initializedWorker.current === calculationWorker.current, {
          quotes: received.quotes,
          buyOrders: received.buyOrders,
          removedQuotes: received.clearedQuoteKeys,
          unavailableAdded: received.clearedQuoteKeys,
        });
        Object.assign(pendingQuotes, received.quotes);
        Object.assign(pendingBuyOrders, received.buyOrders);
        pendingClearedQuoteKeys.push(...received.clearedQuoteKeys);
        pendingQuoteBatches += 1;
        if (pendingQuoteBatches >= PRICE_QUOTE_COMMIT_BATCHES) commitPendingQuotes();
      });
    }
    historyRequested.current.clear();
    failedHistoryRequests.current.clear();
    historyQueue.current.clear();
    priceLoadActiveRef.current = true;
    setPricesReady(false);
    updateLoadState((previous) => ({ ...previous, active: true, phase: 'prices', retrying: false, done: 0, total: priceJobs.length, failures: 0, rateLimitFailures: 0, emptyQuoteCount: 0, hasCachedData: Object.values(marketQuotes).some((quote) => quote.server === server) }), true);
    void (async () => {
      let cacheSnapshotAt: number | null = null;
      const applyCachedSnapshot = (cached: Awaited<ReturnType<typeof readBrowserMarketSnapshot>>) => {
        if (isCancelled) return;
        if (cached.prices.length) {
          const converted = convertPriceRows(cached.prices, server);
          const workerReady = calculationWorker.current !== null && initializedWorker.current === calculationWorker.current;
          if (!workerReady) {
            setUnavailableQuotes((previous) => {
              const next = new Set(previous);
              for (const key of converted.clearedQuoteKeys) next.add(key);
              for (const key of Object.keys(converted.quotes)) next.delete(key);
              return next;
            });
            setLiveQuotes((previous) => ({ ...converted.quotes, ...previous }));
            setBuyOrderQuotes((previous) => ({ ...converted.buyOrders, ...previous }));
          }
          postFinderDataDelta(calculationWorker.current, initializedWorker.current === calculationWorker.current, {
            quotes: converted.quotes,
            buyOrders: converted.buyOrders,
            unavailableAdded: converted.clearedQuoteKeys,
          });
        }
        if (cached.history.length) {
          setHistory((previous) => mergeHistory(previous, cached.history, server));
          postFinderDataDelta(calculationWorker.current, initializedWorker.current === calculationWorker.current, { history: cached.history });
        }
        const hasCachedData = cached.prices.length + cached.history.length > 0;
        if (hasCachedData) {
          updateLoadState((previous) => ({ ...previous, hasCachedData: true, lastSuccessAt: previous.lastSuccessAt ?? cached.cachedAt }));
        }
      };
      try {
        const cached = await readBrowserMarketSnapshot(server, priorityPriceIds);
        if (isCancelled) return;
        cacheSnapshotAt = cached.cachedAt;
        applyCachedSnapshot(cached);
      } catch {
        // IndexedDB is an optional acceleration layer; continue with app memory and the network.
      }
      if (isCancelled) return;

      let cursor = 0;
      let failures = 0;
      let rateLimitFailures = 0;
      let completedJobs = 0;
      const worker = async () => {
        while (!isCancelled) {
          const index = cursor;
          cursor += 1;
          if (index >= priceJobs.length) return;
          try {
            await priceJobs[index]();
          } catch (error) {
            failures += 1;
            if (error instanceof MarketRequestError && error.status === 429) rateLimitFailures += 1;
          } finally {
            if (!isCancelled) {
              completedJobs += 1;
              if (completedJobs % 4 === 0 || completedJobs === priceJobs.length) {
                updateLoadState((previous) => previous.phase === 'prices'
                  ? ({ ...previous, done: completedJobs, total: priceJobs.length, failures, rateLimitFailures })
                  : ({ ...previous, failures, rateLimitFailures }));
              }
            }
          }
          if (!isCancelled) await new Promise((resolve) => setTimeout(resolve, PRICE_BATCH_DELAY_MS));
        }
      };
      await Promise.all(Array.from({ length: PRICE_REQUEST_CONCURRENCY }, worker));
      if (isCancelled) return;
      commitPendingQuotes();
      priceLoadActiveRef.current = false;
      const historyStillPending = historyRequestInFlightRef.current || historyQueue.current.size > 0 || !historyCandidateCollectionReadyRef.current;
      updateLoadState((previous) => historyStillPending
        ? ({ ...previous, active: true, phase: 'history', retrying: false, failures, rateLimitFailures, lastSuccessAt: failures < priceJobs.length ? Date.now() : previous.lastSuccessAt ?? cacheSnapshotAt })
        : ({ ...previous, active: false, phase: 'prices', done: priceJobs.length, total: priceJobs.length, retrying: false, failures, rateLimitFailures, lastSuccessAt: failures < priceJobs.length ? Date.now() : previous.lastSuccessAt ?? cacheSnapshotAt }), true);
      setPricesReady(true);
      setBackgroundRecalcVersion((version) => version + 1);
    })();

    return () => {
      isCancelled = true;
      priceLoadActiveRef.current = false;
    };
  }, [hasHydratedStorage, candidatesReady, server, priceRequestIds, refreshToken, marketQuotes, candidates, selectedItem?.id]);

  const allQuotes = useMemo(() => ({ ...marketQuotes, ...liveQuotes }), [marketQuotes, liveQuotes]);
  const calculationContext = useMemo<FinderCalculationContext>(() => ({
    allQuotes, marketQuotes, buyOrderQuotes, history, server, resources, artifactPrices, itemOverrides,
    allManualSellPrices, unavailableQuotes, materialCityMode, materialCity, materialOrder, quality,
    activeSpecs, selectedReturnRate, quantity, returnMode: calculatorPreferences.returnMode,
    premium, returnLocation, sellDestination, locale, maxAgeDays, soldWindowDays, now: calculationNow,
  }), [allQuotes, marketQuotes, buyOrderQuotes, history, server, resources, artifactPrices, itemOverrides, allManualSellPrices, unavailableQuotes, materialCityMode, materialCity, materialOrder, quality, activeSpecs, selectedReturnRate, quantity, calculatorPreferences.returnMode, premium, returnLocation, sellDestination, locale, maxAgeDays, soldWindowDays, calculationNow]);

  const calculationContextRef = useRef(calculationContext);
  const calculateCandidateRow = useCallback((candidate: FinderCandidate): FinderRow => ({
    candidate,
    ...calculateFinderRowValues(candidate, calculationContextRef.current),
  }), []);

  useEffect(() => {
    calculationContextRef.current = calculationContext;
    const worker = calculationWorker.current;
    if (!hasHydratedStorage || !candidatesReady || !worker || initializedWorker.current === worker) return;

    candidateByIdRef.current = new Map(candidates.map((candidate) => [candidate.item.id, candidate]));
    worker.postMessage({
      type: 'init',
      context: calculationContext,
      candidates: candidates.map(({ item, tier, enchant, categoryId, searchText }) => ({ item, tier, enchant, categoryId, searchText })),
    });
    initializedWorker.current = worker;
    workerContextSnapshot.current = calculationContext;
  }, [hasHydratedStorage, candidatesReady, candidates, calculationContext]);

  useEffect(() => {
    calculationContextRef.current = calculationContext;
    const worker = calculationWorker.current;
    const previous = workerContextSnapshot.current;
    if (!worker) {
      if (hasHydratedStorage && candidatesReady && previous !== calculationContext) setCalculationContextVersion((version) => version + 1);
      return;
    }
    if (initializedWorker.current !== worker || !previous || previous === calculationContext) return;

    const dataKeys = new Set(['allQuotes', 'marketQuotes', 'buyOrderQuotes', 'history', 'unavailableQuotes']);
    const patch: Partial<FinderCalculationContext> = {};
    for (const key of Object.keys(calculationContext) as Array<keyof FinderCalculationContext>) {
      if (!dataKeys.has(key) && previous[key] !== calculationContext[key]) {
        (patch as Record<string, unknown>)[key] = calculationContext[key];
      }
    }

    if (Object.keys(patch).length) worker.postMessage({ type: 'context-delta', patch });
    workerContextSnapshot.current = calculationContext;
  }, [calculationContext, hasHydratedStorage, candidatesReady]);

  const deferredQuery = useDeferredValue(query);
  const filterQuery = searchNormalize(deferredQuery);
  const priorityQuery = filterQuery;
  const hasNarrowingFilter = Boolean(filterQuery) || categoryFilter !== 'all' || tierFilter !== 'all' || enchantFilter !== 'all';
  const hasPriorityFilter = Boolean(priorityQuery) || categoryFilter !== 'all' || tierFilter !== 'all' || enchantFilter !== 'all';
  useEffect(() => {
    const worker = calculationWorker.current;
    if (!workerUiReady || !candidatesReady || !worker || initializedWorker.current !== worker) return;
    const viewId = ++latestWorkerViewId.current;
    worker.postMessage({
      type: 'view',
      view: {
        viewId,
        query: deferredQuery,
        category: categoryFilter,
        tier: tierFilter === 'all' ? null : Number(tierFilter),
        enchant: enchantFilter === 'all' ? null : Number(enchantFilter),
        specializedOnly,
        minimumSold,
        onlyVerified,
        sellDestination,
        sortBy,
        sortDirection,
        limit,
        scrollTop,
        viewportHeight,
        expandedRowId,
        freezeList: loadState.active,
      },
    });
  }, [workerUiReady, candidatesReady, deferredQuery, categoryFilter, tierFilter, enchantFilter, specializedOnly, minimumSold, onlyVerified, sellDestination, sortBy, sortDirection, limit, scrollTop, viewportHeight, expandedRowId, loadState.active]);
  const priorityCandidates = useMemo(() => {
    if (tierFilter !== 'all' || enchantFilter !== 'all' || categoryFilter !== 'all' || priorityQuery) {
      const filtered = candidates.filter((candidate) => (
        (tierFilter === 'all' || candidate.tier === Number(tierFilter))
        && (enchantFilter === 'all' || candidate.enchant === Number(enchantFilter))
        && (categoryFilter === 'all' || candidate.categoryId === categoryFilter)
        && (!priorityQuery || candidate.searchText.includes(priorityQuery))
      ));
      if (filtered.length) return filtered.slice(0, 200);
    }
    const selectedCandidate = candidates.find(({ item }) => item.id === selectedItem?.id);
    if (selectedCandidate) return candidates.filter((candidate) => candidate.tier === selectedCandidate.tier && candidate.enchant === selectedCandidate.enchant);
    return candidates.slice(0, 80);
  }, [candidates, selectedItem?.id, tierFilter, enchantFilter, categoryFilter, priorityQuery]);
  const priorityRefreshes = useRef(new Set<string>());
  useEffect(() => {
    if (!hasHydratedStorage || !hasPriorityFilter || priorityCandidates.length === 0) return;
    let isCancelled = false;
    const itemIds = Array.from(new Set(priorityCandidates.flatMap(({ item }) => [
      item.id,
      ...getFallbackRecipe(item.id).map((material) => material.id),
    ])));
    const refreshKey = makePriorityRefreshKey(server, refreshToken, itemIds);
    if (priorityRefreshes.current.has(refreshKey)) return;
    priorityRefreshes.current.add(refreshKey);

    const applyRows = (rows: MarketPrice[]) => {
      if (isCancelled) return;
      const received = convertPriceRows(rows, server);
      const workerReady = calculationWorker.current !== null && initializedWorker.current === calculationWorker.current;
      if (!workerReady) {
        setUnavailableQuotes((previous) => {
          const next = new Set(previous);
          for (const key of received.clearedQuoteKeys) next.add(key);
          for (const key of Object.keys(received.quotes)) next.delete(key);
          return next;
        });
        if (received.clearedQuoteKeys.length || Object.keys(received.quotes).length) setLiveQuotes((previous) => {
          const next = { ...previous };
          for (const key of received.clearedQuoteKeys) delete next[key];
          return { ...next, ...received.quotes };
        });
        if (Object.keys(received.buyOrders).length) setBuyOrderQuotes((previous) => ({ ...previous, ...received.buyOrders }));
      }
      postFinderDataDelta(calculationWorker.current, initializedWorker.current === calculationWorker.current, {
        quotes: received.quotes,
        buyOrders: received.buyOrders,
        removedQuotes: received.clearedQuoteKeys,
        unavailableAdded: received.clearedQuoteKeys,
      });
    };

    void (async () => {
      try {
        const cached = await readBrowserMarketSnapshot(server, itemIds);
        if (isCancelled) return;
        if (cached.prices.length) applyRows(cached.prices);
        for (const [index, batch] of chunk(itemIds, PRICE_BATCH_SIZE).entries()) {
          const rows = await fetchPrices(batch, server, [...CITIES, BLACK_MARKET]);
          if (isCancelled) return;
          try { await writeBrowserMarketSnapshot(server, rows, []); } catch { /* a successful quote remains usable if cache storage fails */ }
          applyRows(rows);
          if (!isCancelled && index < Math.ceil(itemIds.length / PRICE_BATCH_SIZE) - 1) {
            await new Promise((resolve) => window.setTimeout(resolve, PRICE_BATCH_DELAY_MS));
          }
        }
      } catch {
        // The main catalogue loader remains active if a targeted refresh fails.
      } finally {
        if (isCancelled) priorityRefreshes.current.delete(refreshKey);
      }
    })();

    return () => { isCancelled = true; };
  }, [hasHydratedStorage, hasPriorityFilter, priorityCandidates, server, refreshToken]);
  const priorityCandidateIds = useMemo(() => new Set(priorityCandidates.map(({ item }) => item.id)), [priorityCandidates]);
  useEffect(() => {
    if (!hasHydratedStorage || !candidatesReady) {
      setPriorityRows([]);
      setPriorityRowsReady(false);
      return;
    }
    let isCancelled = false;
    const activeWorkerJobs = workerJobs.current;
    let cursor = 0;
    let timer = 0;
    const calculated: FinderRow[] = [];
    setPriorityRows([]);
    setPriorityRowsReady(false);
    const commit = () => {
      if (isCancelled) return;
      if (calculationWorker.current && initializedWorker.current === calculationWorker.current) {
        setPriorityRowsReady(true);
        return;
      }
      startTransition(() => {
        setPriorityRows(calculated);
        setPriorityRowsReady(true);
      });
    };
    const processChunk = () => {
      if (isCancelled) return;
      const chunkStart = cursor;
      const deadline = performance.now() + ROW_CALCULATION_SLICE_MS;
      while (cursor < priorityCandidates.length && (cursor === chunkStart || performance.now() < deadline)) {
        calculated.push(calculateCandidateRow(priorityCandidates[cursor]));
        cursor += 1;
      }
      if (cursor < priorityCandidates.length) {
        timer = window.setTimeout(processChunk, 0);
      } else {
        commit();
      }
    };
    const worker = calculationWorker.current;
    if (worker && initializedWorker.current === worker) {
      const jobId = `priority-${nextWorkerJobId.current++}`;
      activeWorkerJobs.set(jobId, {
        candidates: priorityCandidates,
        candidateById: new Map(priorityCandidates.map((candidate) => [candidate.item.id, candidate])),
        onDone: commit,
        onError: () => { calculated.length = 0; cursor = 0; processChunk(); },
      });
      worker.postMessage({ type: 'calculate', jobId, itemIds: priorityCandidates.map(({ item }) => item.id) });
    } else processChunk();
    return () => {
      isCancelled = true;
      window.clearTimeout(timer);
      for (const [jobId, job] of activeWorkerJobs) {
        if (job.candidates === priorityCandidates) {
          activeWorkerJobs.delete(jobId);
          worker?.postMessage({ type: 'cancel', jobId });
        }
      }
    };
  }, [hasHydratedStorage, candidatesReady, priorityCandidates, calculateCandidateRow, calculationContextVersion]);
  const backgroundCandidates = useMemo(() => candidates.filter(({ item }) => !priorityCandidateIds.has(item.id)), [candidates, priorityCandidateIds]);
  useEffect(() => {
    if (!hasHydratedStorage || !candidatesReady || !priorityRowsReady || backgroundRecalcVersion === 0) {
      historyCandidateCollectionReadyRef.current = false;
      setHistoryCandidateCollectionReady(false);
      return;
    }
    if (backgroundCandidates.length === 0) {
      flushHistoryCandidates();
      historyCandidateCollectionReadyRef.current = true;
      setHistoryCandidateCollectionReady(true);
    }
  }, [hasHydratedStorage, candidatesReady, priorityRowsReady, backgroundRecalcVersion, backgroundCandidates.length, flushHistoryCandidates]);

  useEffect(() => {
    if (!hasHydratedStorage || backgroundCandidates.length === 0 || backgroundRecalcVersion === 0) {
      setBackgroundRows([]);
      return;
    }
    historyCandidateCollectionReadyRef.current = false;
    setHistoryCandidateCollectionReady(false);
    let isCancelled = false;
    const activeWorkerJobs = workerJobs.current;
    let cursor = 0;
    const calculated: FinderRow[] = [];
    let timer = 0;
    const commit = () => {
      if (isCancelled) return;
      flushHistoryCandidates();
      historyCandidateCollectionReadyRef.current = true;
      setHistoryCandidateCollectionReady(true);
      if (calculationWorker.current && initializedWorker.current === calculationWorker.current) return;
      startTransition(() => setBackgroundRows(calculated));
    };
    const processChunk = () => {
      if (isCancelled) return;
      const chunkStart = cursor;
      const deadline = performance.now() + ROW_CALCULATION_SLICE_MS;
      while (cursor < backgroundCandidates.length && (cursor === chunkStart || performance.now() < deadline)) {
        calculated.push(calculateCandidateRow(backgroundCandidates[cursor]));
        cursor += 1;
      }
      if (cursor < backgroundCandidates.length) {
        timer = window.setTimeout(processChunk, 0);
      } else {
        commit();
      }
    };
    const worker = calculationWorker.current;
    if (worker && initializedWorker.current === worker) {
      const jobId = `background-${nextWorkerJobId.current++}`;
      activeWorkerJobs.set(jobId, {
        candidates: backgroundCandidates,
        candidateById: new Map(backgroundCandidates.map((candidate) => [candidate.item.id, candidate])),
        onDone: commit,
        onError: () => { calculated.length = 0; cursor = 0; processChunk(); },
      });
      worker.postMessage({ type: 'calculate', jobId, itemIds: backgroundCandidates.map(({ item }) => item.id) });
    } else timer = window.setTimeout(processChunk, 0);
    return () => {
      isCancelled = true;
      window.clearTimeout(timer);
      for (const [jobId, job] of activeWorkerJobs) {
        if (job.candidates === backgroundCandidates) {
          activeWorkerJobs.delete(jobId);
          worker?.postMessage({ type: 'cancel', jobId });
        }
      }
    };
  }, [hasHydratedStorage, backgroundCandidates, backgroundRecalcVersion, calculateCandidateRow, calculationContextVersion, flushHistoryCandidates]);
  const fallbackRows = useMemo(() => hasNarrowingFilter ? priorityRows : [...priorityRows, ...backgroundRows], [hasNarrowingFilter, priorityRows, backgroundRows]);

  // Start checking each profitable, fully priced candidate as soon as its quote batch reaches the worker.
  // A single queue runner keeps history concurrency at one and the 500 ms pause between requests.
  useEffect(() => {
    if (!hasHydratedStorage || !candidatesReady) return;
    let isCancelled = false;
    let completedBatches = 0;
    let failures = 0;
    let rateLimitFailures = 0;
    const generationServer = server;
    const generationWindow = soldWindowDays;
    const estimateQueuedBatches = () => {
      const groups = new Map<string, number>();
      for (const request of historyQueue.current.values()) {
        if (request.server !== generationServer) continue;
        const groupKey = `${request.city}::${request.quality}`;
        groups.set(groupKey, (groups.get(groupKey) ?? 0) + 1);
      }
      return [...groups.values()].reduce((sum, count) => sum + Math.ceil(count / HISTORY_BATCH_SIZE), 0);
    };
    const wait = (milliseconds: number) => new Promise<void>((resolve) => window.setTimeout(resolve, milliseconds));

    void (async () => {
      while (!isCancelled) {
        const pending = sortHistoryCandidates([...historyQueue.current.values()]
          .filter((request) => request.server === generationServer && request.key.endsWith(`::${generationWindow}`)));
        if (!pending.length) {
          if (historyCandidateCollectionReadyRef.current) break;
          await wait(100);
          continue;
        }

        // Let candidates from the same arriving quote updates collect briefly, then pick the highest-profit city group.
        await wait(200);
        if (isCancelled) break;
        const sortedPending = sortHistoryCandidates([...historyQueue.current.values()]
          .filter((request) => request.server === generationServer && request.key.endsWith(`::${generationWindow}`)));
        if (!sortedPending.length) continue;
        const first = sortedPending[0];
        const batch = sortedPending
          .filter((request) => request.city === first.city && request.quality === first.quality)
          .slice(0, HISTORY_BATCH_SIZE);
        const jobKeys = batch.map((request) => request.key);
        for (const request of batch) {
          historyQueue.current.delete(request.key);
          historyRequested.current.add(request.key);
        }

        historyRequestInFlightRef.current = true;
        updateLoadState((previous) => ({
          ...previous,
          active: true,
          phase: 'history',
          retrying: false,
          done: completedBatches,
          total: Math.max(completedBatches + 1, completedBatches + estimateQueuedBatches() + 1),
          failures,
          rateLimitFailures,
        }), true);

        try {
          const entries = await fetchHistoryPrices(batch.map((request) => request.itemId), generationServer, [first.city], 24, generationWindow, () => {
            if (!isCancelled) updateLoadState((previous) => ({ ...previous, retrying: true }));
          });
          if (!isCancelled) {
            const status = historyResponseStatus(true);
            setHistoryVerification((previous) => {
              const next = { ...previous };
              for (const key of jobKeys) next[key] = status;
              return next;
            });
          }
          if (entries.length) {
            updateLoadState((previous) => ({ ...previous, hasCachedData: true }));
            try { await writeBrowserMarketSnapshot(generationServer, [], entries); } catch { /* keep successful network data when cache is unavailable */ }
            if (!isCancelled) {
              historyRef.current = mergeHistory(historyRef.current, entries, generationServer);
              setHistory((previous) => mergeHistory(previous, entries, generationServer));
              postFinderDataDelta(calculationWorker.current, initializedWorker.current === calculationWorker.current, { history: entries });
            }
          }
        } catch (error) {
          failures += 1;
          if (error instanceof MarketRequestError && error.status === 429) rateLimitFailures += 1;
          for (const key of jobKeys) {
            failedHistoryRequests.current.add(key);
            historyRequested.current.delete(key);
          }
          setHistoryVerification((previous) => {
            const next = { ...previous };
            for (const key of jobKeys) next[key] = 'failed';
            return next;
          });
        } finally {
          historyRequestInFlightRef.current = false;
          if (isCancelled) {
            for (const request of batch) {
              historyRequested.current.delete(request.key);
              historyQueue.current.set(request.key, request);
            }
          } else {
            completedBatches += 1;
            const collectionPending = !historyCandidateCollectionReadyRef.current;
            const queuedBatches = estimateQueuedBatches();
            updateLoadState((previous) => ({
              ...previous,
              active: priceLoadActiveRef.current || collectionPending || queuedBatches > 0,
              phase: priceLoadActiveRef.current && !collectionPending && queuedBatches === 0 ? 'prices' : 'history',
              done: completedBatches,
              total: Math.max(completedBatches, completedBatches + queuedBatches + Number(collectionPending)),
              failures,
              rateLimitFailures,
            }), true);
          }
        }
        if (!isCancelled) await wait(HISTORY_BATCH_DELAY_MS);
      }

      if (!isCancelled) {
        historyRequestInFlightRef.current = false;
        const stillPending = historyQueue.current.size > 0 || !historyCandidateCollectionReadyRef.current;
        updateLoadState((previous) => ({
          ...previous,
          active: priceLoadActiveRef.current || stillPending,
          phase: priceLoadActiveRef.current && !stillPending ? 'prices' : previous.phase,
          retrying: false,
          failures,
          rateLimitFailures,
        }), true);
      }
    })();

    return () => { isCancelled = true; };
  }, [hasHydratedStorage, candidatesReady, server, soldWindowDays, quality]);

  const deferredFallbackRows = useDeferredValue(fallbackRows);
  const fallbackFilteredRows = useMemo(() => {
    const normalizedQuery = searchNormalize(deferredQuery);
    const filtered = deferredFallbackRows.filter((row) => {
      if (normalizedQuery && !row.candidate.searchText.includes(normalizedQuery)) return false;
      if (categoryFilter !== 'all' && row.candidate.categoryId !== categoryFilter) return false;
      if (tierFilter !== 'all' && row.candidate.tier !== Number(tierFilter)) return false;
      if (enchantFilter !== 'all' && row.candidate.enchant !== Number(enchantFilter)) return false;
      if (specializedOnly && getCraftingSpecBonus(row.candidate.item, specs).directItemLevel <= 0) return false;
      // Unknown volume stays visible while history is pending or unavailable; only known values are threshold-filtered.
      if (row.soldPerDay !== null && row.soldPerDay < minimumSold) return false;
      if (sellDestination === 'royal' && row.market !== 'royal') return false;
      if (sellDestination === 'blackMarket' && row.market !== 'blackMarket') return false;
      return true;
    });
    return filtered;
  }, [deferredFallbackRows, deferredQuery, categoryFilter, tierFilter, enchantFilter, specializedOnly, specs, minimumSold, sellDestination]);
  const fallbackHiddenRowCount = onlyVerified ? fallbackFilteredRows.filter((row) => !isVerifiedFinderRow(row)).length : 0;
  const fallbackVisibleRows = useMemo(() => {
    const eligible = onlyVerified ? fallbackFilteredRows.filter(isVerifiedFinderRow) : [...fallbackFilteredRows];
    eligible.sort((a, b) => {
      if (!onlyVerified && sortBy === 'profit') {
        const verificationOrder = compareVerifiedRowsFirst(a, b);
        if (verificationOrder) return verificationOrder;
      }
      let comparison = 0;
      if (sortBy === 'potential') comparison = (calculateDailyPotential(a.profit, a.soldUnitsInWindow, a.salesWindowDays) ?? -Infinity) - (calculateDailyPotential(b.profit, b.soldUnitsInWindow, b.salesWindowDays) ?? -Infinity);
      else if (sortBy === 'margin') comparison = a.margin - b.margin;
      else if (sortBy === 'sold') comparison = (a.soldPerDay ?? -1) - (b.soldPerDay ?? -1);
      else if (sortBy === 'materials') comparison = a.materialCost - b.materialCost;
      else if (sortBy === 'sale') comparison = (a.salePrice ?? -1) - (b.salePrice ?? -1);
      else if (sortBy === 'focus') comparison = a.focusCost - b.focusCost;
      else if (sortBy === 'market') comparison = String(a.market ?? '').localeCompare(String(b.market ?? ''));
      else comparison = a.profit - b.profit;
      return (sortDirection === 'desc' ? -comparison : comparison) || b.profit - a.profit;
    });
    return limit === 0 ? eligible : eligible.slice(0, limit);
  }, [fallbackFilteredRows, onlyVerified, sortBy, sortDirection, limit]);

  const visibleRows = workerUiReady ? workerView.rows : fallbackVisibleRows;
  const totalRows = workerUiReady ? workerView.rowCount : fallbackVisibleRows.length;
  const hiddenRowCount = workerUiReady ? workerView.hiddenRowCount : fallbackHiddenRowCount;
  const fallbackProfitableCount = useMemo(() => fallbackRows.filter((row) => row.profitable).length, [fallbackRows]);
  const profitableCount = workerUiReady ? workerView.profitableCount : fallbackProfitableCount;
  const pendingVerificationCount = Object.entries(historyVerification).filter(([key, status]) => key.startsWith(`${server}::`) && key.endsWith(`::${soldWindowDays}`) && status === 'pending').length;
  const serverHistoryCandidateCount = historyCandidates.filter((candidate) => candidate.server === server).length;
  const checkedHistoryCandidateCount = Math.max(0, serverHistoryCandidateCount - pendingVerificationCount);
  const verifyingHistory = !historyCandidateCollectionReady || pendingVerificationCount > 0 || (loadState.active && (loadState.phase === 'prices' || loadState.phase === 'history'));
  const verificationInProgress = onlyVerified && visibleRows.length === 0 && verifyingHistory;
  const verificationFinishedEmpty = onlyVerified && visibleRows.length === 0 && !verifyingHistory && pricesReady && candidatesReady && priorityRowsReady;
  const displayedTopRow = workerUiReady ? workerView.topRow : visibleRows.find((row) => row.profitable && isVerifiedFinderRow(row)) ?? null;
  const rowHeight = 58;
  const expandedDetailHeight = 92;
  const fallbackExpandedRowIndex = expandedRowId ? fallbackVisibleRows.findIndex((row) => row.candidate.item.id === expandedRowId) : -1;
  const expandedRowIndex = workerUiReady ? workerView.expandedRowIndex : fallbackExpandedRowIndex;
  const logicalScrollTop = expandedRowIndex >= 0 && scrollTop > expandedRowIndex * rowHeight
    ? scrollTop - expandedDetailHeight
    : scrollTop;
  const visibleCount = Math.max(8, Math.ceil(viewportHeight / rowHeight) + 6);
  const fallbackStartIndex = Math.min(Math.max(0, Math.floor(logicalScrollTop / rowHeight) - 3), Math.max(0, fallbackVisibleRows.length - visibleCount));
  const startIndex = workerUiReady ? workerView.startIndex : fallbackStartIndex;
  const renderedRows = workerUiReady ? visibleRows : visibleRows.slice(startIndex, startIndex + visibleCount);
  const progressPct = loadState.total > 0 ? Math.round((loadState.done / loadState.total) * 100) : 0;
  const errorText = locale === 'es' ? 'Algunos lotes fallaron; conservamos los precios que sí llegaron.' : 'Some batches failed; prices already received are kept.';
  const retryText = locale === 'es' ? 'Límite de consultas alcanzado, reintentando...' : 'Query limit reached, retrying...';

  const handleOpenCalculator = useCallback((row: FinderRow) => {
    setSelectedTreeItem(row.candidate.treeItem);
    setSelectedItem(row.candidate.item);
    setCurrentView('calculator');
  }, [setSelectedTreeItem, setCurrentView, setSelectedItem]);

  const toggleExpandedRow = useCallback((itemId: string) => {
    setExpandedRowId((current) => current === itemId ? null : itemId);
  }, []);

  const refreshAll = useCallback(() => setRefreshToken((token) => token + 1), []);
  const changeSort = (column: SortBy) => {
    if (sortBy === column) setSortDirection((direction) => direction === 'asc' ? 'desc' : 'asc');
    else {
      setSortBy(column);
      setSortDirection(column === 'materials' || column === 'focus' ? 'asc' : 'desc');
    }
  };
  const sortIcon = (column: SortBy) => sortBy === column || (column === 'profit' && sortBy === 'margin')
    ? sortDirection === 'asc' ? <ChevronUp size={13} /> : <ChevronDown size={13} />
    : null;
  const sortHeaderAttributes = (column: SortBy) => {
    const active = sortBy === column || (column === 'profit' && sortBy === 'margin');
    return { 'aria-pressed': active, 'data-sort-direction': active ? sortDirection : 'none' };
  };

  useEffect(() => {
    const node = tableScroller.current;
    if (!node) return;
    const updateSize = () => setViewportHeight(node.clientHeight || 700);
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return (
    <section className={styles.page}>
      <header className={styles.header}>
        <div>
          <div className={styles.eyebrow}>{locale === 'es' ? 'HEARTHFORGE · MERCADO' : 'HEARTHFORGE · MARKET'}</div>
          <h1>{locale === 'es' ? 'Buscador de beneficios de crafteo' : 'Crafting profit finder'}</h1>
          <p>{locale === 'es' ? 'Compara objetos crafteables y mercados con tus precios, retorno y configuración actuales.' : 'Compare craftable items and markets using your current prices, return rate, and settings.'}</p>
        </div>
        <div className={styles.headerMeta}>
          <label className={styles.serverPicker}>
            <span>{locale === 'es' ? 'Servidor' : 'Server'}</span>
            <StyledSelect className={styles.serverSelect} ariaLabel={locale === 'es' ? 'Servidor' : 'Server'} value={server} onChange={(value) => setServer(value as Server)} options={[
              { value: 'west', label: 'Americas · West' }, { value: 'europe', label: 'Europe' }, { value: 'east', label: 'Asia · East' },
            ]} />
          </label>
          <span className={styles.updated}><i className={loadState.active ? styles.loadingDot : styles.readyDot} />{locale === 'es' ? 'Precios actualizados' : 'Prices updated'} {formatElapsed(loadState.lastSuccessAt, locale)}</span>
          <button className={styles.refreshButton} type="button" onClick={refreshAll} disabled={loadState.active} title={locale === 'es' ? 'Actualizar todos los precios' : 'Refresh all prices'}><RefreshCw size={15} />{locale === 'es' ? 'Actualizar' : 'Refresh'}</button>
        </div>
      </header>

      <section className={styles.bestCard}>
        <div className={styles.bestBar}>
          <Trophy size={15} className={styles.bestIcon} />
          <strong className={styles.bestTitle}>{locale === 'es' ? 'Lo mejor ahora' : 'Best right now'}</strong>
          {displayedTopRow ? <>
            <span className={styles.bestName}><strong>{displayedTopRow.candidate.treeName}</strong><small>T{displayedTopRow.candidate.tier}.{displayedTopRow.candidate.enchant} · {displayedTopRow.saleCity || '—'}</small></span>
            <span className={styles.bestProfit}><strong>{displayedTopRow.complete ? formatNumber(displayedTopRow.profit) : '—'}</strong><small>{displayedTopRow.market === 'royal' ? 'RY' : displayedTopRow.market === 'blackMarket' ? 'BM' : '—'} · {displayedTopRow.complete ? `${formatNumber(displayedTopRow.margin, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%` : (locale === 'es' ? 'Faltan precios' : 'Missing prices')}</small></span>
          </> : <span className={`${styles.emptyTop} ${verifyingHistory ? styles.emptyTopVerifying : ''}`}>
            <span>{verifyingHistory
              ? (locale === 'es' ? 'Verificando precios y ventas…' : 'Verifying prices and sales…')
              : loadState.active || !candidatesReady || !priorityRowsReady
                ? (locale === 'es' ? 'Cargando cotizaciones…' : 'Loading quotes…')
                : (locale === 'es' ? 'Sin resultados rentables con precios completos y actuales.' : 'No profitable results with complete, current prices.')}</span>
            {verifyingHistory && <span className={styles.bestVerifyTrack} role="progressbar" aria-label={locale === 'es' ? 'Verificando historial de ventas' : 'Checking sales history'} aria-valuemin={0} aria-valuemax={loadState.total || undefined} aria-valuenow={loadState.total > 0 && loadState.phase === 'history' ? loadState.done : undefined}>
              <i style={loadState.total > 0 && loadState.phase === 'history' ? { transform: `scaleX(${loadState.done / loadState.total})` } : undefined} />
            </span>}
          </span>}
          <button className={styles.bestAction} aria-label={expandedBest ? (locale === 'es' ? 'Contraer Lo mejor ahora' : 'Collapse Best right now') : (locale === 'es' ? 'Expandir Lo mejor ahora' : 'Expand Best right now')} aria-expanded={expandedBest} onClick={() => setExpandedBest((value) => !value)}>
            {expandedBest ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
          </button>
        </div>
        {expandedBest && displayedTopRow && <div className={styles.bestDetails}>
              <span>{locale === 'es' ? 'Vender en' : 'Sell in'} <b>{displayedTopRow.market === 'royal' ? 'Royal' : displayedTopRow.market === 'blackMarket' ? 'Black Market' : '—'}</b></span>
              <span>{locale === 'es' ? 'Materiales' : 'Materials'} <b>{displayedTopRow.complete ? formatNumber(displayedTopRow.materialCost) : (locale === 'es' ? 'Faltan precios' : 'Missing prices')}</b></span>
              <span>{locale === 'es' ? 'Precio de venta' : 'Sale price'} <b>{displayedTopRow.salePrice ? formatNumber(displayedTopRow.salePrice) : '—'}</b></span>
              <button onClick={() => handleOpenCalculator(displayedTopRow)}>{locale === 'es' ? 'Abrir calculadora' : 'Open calculator'}</button>
        </div>}
      </section>

      <section className={styles.configCard}>
        <div className={styles.configSummary}>
          <div><Settings2 size={17} /><strong>{locale === 'es' ? 'Configuración' : 'Configuration'}</strong></div>
          <span>{formatNumber(selectedReturnRate, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}% {locale === 'es' ? 'retorno' : 'return'}</span>
          <span>{premium ? 'Premium' : (locale === 'es' ? 'Sin Premium' : 'No Premium')}</span>
          <span>{useFocus ? (locale === 'es' ? 'Con enfoque' : 'With focus') : (locale === 'es' ? 'Sin enfoque' : 'No focus')}</span>
          <button onClick={() => setExpandedConfig((value) => !value)} aria-expanded={expandedConfig}>{expandedConfig ? (locale === 'es' ? 'Cerrar' : 'Close') : (locale === 'es' ? 'Editar' : 'Edit')}</button>
        </div>
        {expandedConfig && <FinderConfigPanel
          locale={locale}
          values={{ returnLocation, dailyBonus, specsSource, materialOrder, materialCityMode, materialCity, sellDestination, quality, maxAgeDays, soldWindowDays, sortBy, quantity, limit, useFocus, premium }}
          onChange={(key, value) => {
            switch (key) {
              case 'returnLocation': setReturnLocation(value as ReturnLocation); break;
              case 'dailyBonus': setDailyBonus(Number(value)); break;
              case 'specsSource': setSpecsSource(value as 'max' | 'mine'); break;
              case 'materialOrder': setMaterialOrder(value as MaterialOrder); break;
              case 'materialCityMode': setMaterialCityMode(value as 'cheapest' | 'specific'); break;
              case 'materialCity': setMaterialCity(String(value)); break;
              case 'sellDestination': setSellDestination(value as SellDestination); break;
              case 'quality': setQuality(value === 'expected' ? 'expected' : Number(value)); break;
              case 'maxAgeDays': setMaxAgeDays(Number(value)); break;
              case 'soldWindowDays': setSoldWindowDays(Number(value)); break;
          case 'sortBy': setSortBy(value as SortBy); setSortDirection(value === 'materials' || value === 'focus' ? 'asc' : 'desc'); break;
              case 'quantity': setQuantity(Number(value)); break;
              case 'limit': setLimit(Number(value)); break;
              case 'useFocus': setUseFocus(Boolean(value)); break;
              case 'premium': setPremium(Boolean(value)); break;
            }
          }}
        />}
      </section>

      <section className={styles.listPanel}>
        <div className={styles.filterBar}>
          <label className={styles.search}><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={locale === 'es' ? 'Buscar objeto…' : 'Search item…'} /></label>
          <StyledSelect className={styles.filterSelect} ariaLabel={locale === 'es' ? 'Categoría' : 'Category'} value={categoryFilter} onChange={setCategoryFilter} options={[{ value: 'all', label: locale === 'es' ? 'Categoría: todas' : 'Category: all' }, ...CATEGORIES.map((category) => ({ value: category.id, label: getCategoryName(category, locale) }))]} />
          <StyledSelect className={styles.filterSelect} ariaLabel="Tier" value={tierFilter} onChange={setTierFilter} options={[{ value: 'all', label: 'Tier · Todos' }, ...TIERS.map((tier) => ({ value: String(tier), label: `T${tier}` }))]} />
          <StyledSelect className={styles.filterSelect} ariaLabel={locale === 'es' ? 'Encantamiento' : 'Enchantment'} value={enchantFilter} onChange={setEnchantFilter} options={[{ value: 'all', label: locale === 'es' ? 'Encantamiento: todos' : 'Enchantment: all' }, ...ENCHANTS.map((enchant) => ({ value: String(enchant), label: `.${enchant}` }))]} />
          <label className={styles.minimumSold} title={locale === 'es' ? 'Las filas sin historial se mantienen visibles; el mínimo solo se aplica cuando hay datos.' : 'Rows without history remain visible; the minimum applies only when data exists.'}><span>{locale === 'es' ? 'Min. vendidos/día' : 'Min sold/day'}<small className={styles.minimumSoldHint}>{locale === 'es' ? 'Sin historial no se oculta' : 'No history stays visible'}</small></span><input type="number" min="0" value={minimumSold} onChange={(event) => setMinimumSold(Math.max(0, Number(event.target.value) || 0))} /></label>
          <label className={styles.checkLabel}><input type="checkbox" checked={specializedOnly} onChange={(event) => setSpecializedOnly(event.target.checked)} />{locale === 'es' ? 'Solo mi especialización' : 'My specialization only'}</label>
          <label className={styles.checkLabel}><input type="checkbox" checked={onlyVerified} onChange={(event) => setOnlyVerified(event.target.checked)} />{locale === 'es' ? 'Solo verificados' : 'Verified only'}</label>
          <label className={styles.checkLabel}><input type="checkbox" checked={showDailyPotential} onChange={(event) => {
            const enabled = event.target.checked;
            setShowDailyPotential(enabled);
            if (!enabled && sortBy === 'potential') { setSortBy('profit'); setSortDirection('desc'); }
          }} />{locale === 'es' ? 'Potencial diario' : 'Daily potential'}</label>
        </div>

        <div className={styles.listMeta}>
          <strong>{formatNumber(totalRows)} {locale === 'es' ? 'crafteos' : 'crafts'}</strong>
          {onlyVerified && hiddenRowCount > 0 && <span className={styles.hiddenCount}>{formatNumber(hiddenRowCount)} {locale === 'es' ? 'filas ocultas por el filtro' : 'rows hidden by filter'}</span>}
          <span className={styles.metaProfit}>{formatNumber(profitableCount)} {locale === 'es' ? 'rentables verificados' : 'verified profitable'} · {formatNumber(pendingVerificationCount)} {locale === 'es' ? 'pendientes de verificar' : 'pending verification'}</span>
          <span className={styles.profitDisclaimer} title={locale === 'es' ? 'El beneficio no incluye tarifa de estación. Los precios provienen de reportes de jugadores (AODP) y pueden estar desactualizados.' : 'Profit excludes the station fee. Prices come from player reports (AODP) and may be outdated.'}>
            <Info size={14} role="img" aria-label={locale === 'es' ? 'Aviso sobre beneficio y precios' : 'Profit and price data notice'} />
          </span>
          {loadState.emptyQuoteCount > 0 && <span className={styles.emptyQuoteNotice} role="status">{locale === 'es' ? `Sin cotizaciones recientes para ${formatNumber(loadState.emptyQuoteCount)} objetos` : `No recent quotes for ${formatNumber(loadState.emptyQuoteCount)} items`}</span>}
          <p>{formatNumber(selectedReturnRate, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}% · {returnLocation === 'hideout' ? (locale === 'es' ? 'Escondite' : 'Hideout') : returnLocation === 'bonus' ? (locale === 'es' ? 'Ciudad con bonus' : 'City bonus') : materialCity} · {premium ? 'Premium' : (locale === 'es' ? 'Sin Premium' : 'No Premium')} · {useFocus ? (locale === 'es' ? 'Enfoque' : 'Focus') : (locale === 'es' ? 'Sin enfoque' : 'No focus')}</p>
          <div className={styles.progressInline} aria-live="polite" data-active={loadState.total > 0}>
            <div className={styles.progressLine}><span style={{ transform: `scaleX(${progressPct / 100})` }} /></div>
            <div>{loadState.total > 0 && <><span>{loadState.active
              ? loadState.phase === 'prices'
                ? (locale === 'es' ? `Cargando ${formatNumber(loadState.done)} de ${formatNumber(loadState.total)} lotes…` : `Loading ${formatNumber(loadState.done)} of ${formatNumber(loadState.total)} batches…`)
                : (locale === 'es' ? `Cargando historial ${formatNumber(loadState.done)} de ${formatNumber(loadState.total)} lotes…` : `Loading history ${formatNumber(loadState.done)} of ${formatNumber(loadState.total)} batches…`)
              : (locale === 'es' ? 'Carga de mercado completa' : 'Market load complete')}</span><b>{progressPct}% · {formatNumber(loadState.done)}/{formatNumber(loadState.total)}</b></>}</div>
            {loadState.failures > 0 && <small><AlertTriangle size={13} />{errorText}</small>}
            {loadState.retrying && <small className={styles.retryInfo}>{retryText}</small>}
            {loadState.rateLimitFailures > 0 && <small className={styles.rateLimitWarning} role="status">
              <AlertTriangle size={13} />
              {loadState.hasCachedData
                ? (locale === 'es'
                  ? 'AODP siguió limitando las consultas tras reintentar. Se conservan los datos de caché del navegador; cada fila muestra la antigüedad del dato.'
                  : 'AODP continued rate limiting after retry. Browser-cached data is retained; each row shows its data age.')
                : (locale === 'es'
                  ? 'AODP siguió limitando las consultas tras reintentar. No hay registros en IndexedDB para este servidor; se mantienen los precios que ya estaban en pantalla.'
                  : 'AODP continued rate limiting after retry. No IndexedDB records exist for this server; prices already on screen are retained.')}
            </small>}
          </div>
        </div>

        <div className={`${styles.tableHeader}${showDailyPotential ? ` ${styles.withPotential}` : ''}`}>
          <span>{locale === 'es' ? 'OBJETO' : 'ITEM'}</span>
          <button {...sortHeaderAttributes('profit')} className={sortBy === 'profit' || sortBy === 'margin' ? styles.activeSort : ''} onClick={() => changeSort('profit')}>{locale === 'es' ? 'BENEFICIO' : 'PROFIT'} {sortIcon('profit')}</button>
          {showDailyPotential && <button {...sortHeaderAttributes('potential')} className={`${styles.potentialHeader}${sortBy === 'potential' ? ` ${styles.activeSort}` : ''}`} title={locale === 'es' ? `Estimación conservadora: usa las ${soldWindowDays} fechas más recientes del historial, en la ciudad de venta.` : `Conservative estimate: uses the ${soldWindowDays} most recent history dates in the sale city.`} onClick={() => changeSort('potential')}>{locale === 'es' ? 'POTENCIAL DIARIO' : 'DAILY POTENTIAL'} {sortIcon('potential')}</button>}
          <button {...sortHeaderAttributes('materials')} className={sortBy === 'materials' ? styles.activeSort : ''} onClick={() => changeSort('materials')}>{locale === 'es' ? 'MATERIALES' : 'MATERIALS'} {sortIcon('materials')}</button>
          <button {...sortHeaderAttributes('sale')} className={sortBy === 'sale' ? styles.activeSort : ''} onClick={() => changeSort('sale')}>{locale === 'es' ? 'SE VENDE POR' : 'SELLS FOR'} {sortIcon('sale')}</button>
          <button {...sortHeaderAttributes('sold')} className={sortBy === 'sold' ? styles.activeSort : ''} onClick={() => changeSort('sold')}>SOLD / DAY {sortIcon('sold')}</button>
          <button {...sortHeaderAttributes('market')} className={sortBy === 'market' ? styles.activeSort : ''} onClick={() => changeSort('market')}>{locale === 'es' ? 'MERCADO' : 'MARKET'} {sortIcon('market')}</button>
          <button {...sortHeaderAttributes('focus')} className={sortBy === 'focus' ? styles.activeSort : ''} onClick={() => changeSort('focus')}>{locale === 'es' ? 'ENFOQUE' : 'FOCUS'} {sortIcon('focus')}</button>
        </div>
        <div ref={tableScroller} className={styles.virtualScroller} onPointerDown={() => { lastListInteractionAt.current = Date.now(); }} onKeyDown={() => { lastListInteractionAt.current = Date.now(); }} onScroll={(event) => {
          lastListInteractionAt.current = Date.now();
          latestScrollTop.current = event.currentTarget.scrollTop;
          if (scrollFrame.current !== null) return;
          scrollFrame.current = window.requestAnimationFrame(() => {
            scrollFrame.current = null;
            const nextScrollTop = expandedRowId
              ? latestScrollTop.current
              : Math.floor(latestScrollTop.current / rowHeight) * rowHeight;
            setScrollTop(nextScrollTop);
          });
        }}>
          {verificationInProgress ? <div className={styles.verificationEmpty} role="status">
            <div className={styles.verificationMessage}>{verificationProgressText(checkedHistoryCandidateCount, serverHistoryCandidateCount, locale)}</div>
            <div className={styles.skeletonRows} aria-label={locale === 'es' ? 'Verificando resultados' : 'Verifying results'}>
              {Array.from({ length: 7 }, (_, index) => <div className={styles.skeletonRow} key={index}><i /><i /><i /><i /></div>)}
            </div>
            <button className={styles.showUnverifiedLink} onClick={() => setOnlyVerified(false)}>{locale === 'es' ? 'Ver filas sin verificar' : 'Show unverified rows'}</button>
          </div> : visibleRows.length === 0 && (loadState.active || !candidatesReady || !priorityRowsReady || (workerUiReady && !workerView.ready)) ? <div className={styles.skeletonRows} aria-label={locale === 'es' ? 'Cargando resultados' : 'Loading results'}>
            {Array.from({ length: 7 }, (_, index) => <div className={styles.skeletonRow} key={index}><i /><i /><i /><i /></div>)}
          </div> : verificationFinishedEmpty ? <div className={styles.noRows} role="status">
            <span>{locale === 'es' ? 'La verificación terminó, pero no hay filas verificadas para mostrar.' : 'Verification finished, but there are no verified rows to show.'}</span>
            <button className={styles.showUnverifiedLink} onClick={() => setOnlyVerified(false)}>{locale === 'es' ? 'Ver filas sin verificar' : 'Show unverified rows'}</button>
          </div> : visibleRows.length === 0 ? <div className={styles.noRows}>{locale === 'es' ? 'No hay objetos para estos filtros.' : 'No items match these filters.'}</div> : <div className={styles.virtualRows} style={{ height: totalRows * rowHeight + (expandedRowIndex >= 0 ? expandedDetailHeight : 0) }}>
            {renderedRows.map((row, index) => {
              const absoluteIndex = startIndex + index;
              const translateY = absoluteIndex * rowHeight + (expandedRowIndex >= 0 && absoluteIndex > expandedRowIndex ? expandedDetailHeight : 0);
              return <FinderTableRow
              key={row.candidate.item.id}
              row={row}
              style={{ transform: `translateY(${translateY}px)` }}
              locale={locale}
              showDailyPotential={showDailyPotential}
              expanded={expandedRowId === row.candidate.item.id}
              loadActive={loadState.active}
              historyStatus={historyVerification[historyVerificationKey(server, row.candidate.item.id, row.saleCity, typeof quality === 'number' ? quality : 1, soldWindowDays)]}
              selectedReturnRate={selectedReturnRate}
              onToggle={toggleExpandedRow}
              onOpenCalculator={handleOpenCalculator}
            />;
            })}
          </div>}
        </div>
        {loadState.active && workerView.pendingChanges > 0 && <div className={styles.updateListBar} role="status" aria-live="polite">
          <span>{locale === 'es' ? `${formatNumber(workerView.pendingChanges)} cambios en la lista` : `${formatNumber(workerView.pendingChanges)} list changes`}</span>
          <button type="button" onClick={() => window.dispatchEvent(new Event('profit-finder-apply-list-updates'))}>{locale === 'es' ? 'Actualizar' : 'Update'}</button>
        </div>}
      </section>
    </section>
  );
}
