import { calculateFinderRowValues, type FinderCalculationContext, type FinderRowValues } from '../lib/profitFinderCalculation';
import { getFallbackRecipe } from '../lib/fallbacks';
import type { HistoryEntry } from '../lib/api';
import type { ScopedMarketQuote } from '../lib/marketPriceKeys';
import { makeMarketPriceKey, type MarketDestination } from '../lib/marketPriceKeys';
import type { AlbionItem } from '../lib/items';
import { getCraftingSpecBonus } from '../lib/craftingSpecs';
import { calculateDailyPotential, compareVerifiedRowsFirst, isVerifiedFinderRow } from '../lib/profitFinderHistory';

type CandidateSeed = { item: AlbionItem; tier: number; enchant: number; categoryId: string; searchText: string };
type ContextDataKey = 'allQuotes' | 'marketQuotes' | 'buyOrderQuotes' | 'history';
type ContextDeltaPayload = { patch?: Partial<FinderCalculationContext>; records?: Partial<Record<ContextDataKey, Array<[string, unknown]>>>; removed?: Partial<Record<ContextDataKey, string[]>>; unavailableAdded?: string[]; unavailableRemoved?: string[] };
type ViewSettings = { viewId: number; query: string; category: string; tier: number | null; enchant: number | null; specializedOnly: boolean; minimumSold: number; onlyVerified: boolean; sellDestination: 'royal' | 'blackMarket' | 'best'; sortBy: 'profit' | 'margin' | 'sold' | 'materials' | 'sale' | 'focus' | 'market' | 'potential'; sortDirection: 'asc' | 'desc'; limit: number; scrollTop: number; viewportHeight: number; expandedRowId: string | null; freezeList: boolean };
type HistoryCandidate = { server: string; itemId: string; city: string; quality: number; profit: number };
type WorkerRequest =
  | { type: 'init'; context: FinderCalculationContext; candidates: CandidateSeed[] }
  | { type: 'context-delta'; patch: Partial<FinderCalculationContext> }
  | { type: 'data-delta'; quotes?: Array<[0 | 1, number, number, number, number, number, 0 | 1, number]>; quoteItemIds?: string[]; quoteCities?: string[]; quoteTimestamps?: string[]; quoteSources?: string[]; buyOrders?: Array<[string, string, number, number, string]>; history?: HistoryEntry[]; removedQuotes?: string[]; unavailableAdded?: string[]; unavailableRemoved?: string[] }
  | { type: 'apply-view-updates' }
  | { type: 'view'; view: ViewSettings }
  | { type: 'calculate'; jobId: string; itemIds: string[] }
  | { type: 'cancel'; jobId: string };
type WorkerResponse =
  | { type: 'ready' }
  | { type: 'view'; viewId: number; rows: Array<{ itemId: string; values: FinderRowValues }>; rowCount: number; hiddenRowCount: number; profitableCount: number; pendingChanges: number; startIndex: number; expandedRowIndex: number; topRow: { itemId: string; values: FinderRowValues } | null }
  | { type: 'history-candidates'; candidates: HistoryCandidate[] }
  | { type: 'done'; jobId: string; calculatedCount: number }
  | { type: 'error'; jobId: string; message: string };
type CalculationJob = { jobId: string; itemIds: string[]; cursor: number };

const DIRTY_DEBOUNCE_MS = 275;
const WORKER_SLICE_MS = 20;
const ROW_HEIGHT = 58;
const EXPANDED_DETAIL_HEIGHT = 92;
const WINDOW_OVERSCAN = 6;

let context: FinderCalculationContext | null = null;
const candidates = new Map<string, CandidateSeed>();
const candidateIdsByMaterial = new Map<string, Set<string>>();
const rowValues = new Map<string, FinderRowValues>();
const calculatedIds = new Set<string>();
const cancelledJobs = new Set<string>();
const queuedJobs: CalculationJob[] = [];
const dirtyIds = new Set<string>();
const historyCandidatesReported = new Set<string>();
let activeJob: CalculationJob | null = null;
let dirtyTimer: ReturnType<typeof setTimeout> | undefined;
let viewTimer: ReturnType<typeof setTimeout> | undefined;
let currentView: ViewSettings | null = null;
let freezeViewRequested = false;
let frozenOrder: string[] | null = null;
let frozenIntentKey = '';
let pendingListChangeCount = 0;

function post(message: WorkerResponse) {
  self.postMessage(message);
}

function addDirtyForItem(itemId: string) {
  if (calculatedIds.has(itemId)) dirtyIds.add(itemId);
  for (const candidateId of candidateIdsByMaterial.get(itemId) ?? []) {
    if (calculatedIds.has(candidateId)) dirtyIds.add(candidateId);
  }
}

function addDirtyForSettings() {
  for (const itemId of calculatedIds) dirtyIds.add(itemId);
}

function scheduleDirtyRows() {
  if (dirtyTimer !== undefined) clearTimeout(dirtyTimer);
  dirtyTimer = setTimeout(() => {
    dirtyTimer = undefined;
    if (activeJob || !context || dirtyIds.size === 0) return;
    const itemIds = [...dirtyIds];
    dirtyIds.clear();
    const rows: Array<{ itemId: string; values: FinderRowValues }> = [];
    let cursor = 0;
    const runSlice = () => {
      if (activeJob) {
        for (const itemId of itemIds.slice(cursor)) dirtyIds.add(itemId);
        scheduleDirtyRows();
        return;
      }
      const start = performance.now();
      rows.length = 0;
      while (cursor < itemIds.length && (cursor === 0 || performance.now() - start < WORKER_SLICE_MS)) {
        const itemId = itemIds[cursor++];
        const candidate = candidates.get(itemId);
        if (!candidate) continue;
        const values = calculateFinderRowValues(candidate, context!);
        rowValues.set(itemId, values);
        rows.push({ itemId, values });
      }
      reportHistoryCandidates(rows);
      if (cursor < itemIds.length) setTimeout(runSlice, 0);
      else {
        scheduleView();
        if (dirtyIds.size) scheduleDirtyRows();
      }
    };
    runSlice();
  }, DIRTY_DEBOUNCE_MS);
}

function drainJobs() {
  if (activeJob || !context) return;
  while (queuedJobs.length) {
    const next = queuedJobs.shift()!;
    if (!cancelledJobs.has(next.jobId)) {
      activeJob = next;
      runJobSlice(next);
      return;
    }
    cancelledJobs.delete(next.jobId);
    post({ type: 'done', jobId: next.jobId, calculatedCount: calculatedIds.size });
  }
  if (dirtyIds.size) scheduleDirtyRows();
}

function runJobSlice(job: CalculationJob) {
  if (cancelledJobs.has(job.jobId)) {
    cancelledJobs.delete(job.jobId);
    activeJob = null;
    post({ type: 'done', jobId: job.jobId, calculatedCount: calculatedIds.size });
    drainJobs();
    return;
  }
  const start = performance.now();
  const rows: Array<{ itemId: string; values: FinderRowValues }> = [];
  try {
    while (job.cursor < job.itemIds.length && (job.cursor === 0 || performance.now() - start < WORKER_SLICE_MS)) {
      const itemId = job.itemIds[job.cursor++];
      const candidate = candidates.get(itemId);
      if (!candidate) continue;
      const values = calculateFinderRowValues(candidate, context!);
      rowValues.set(itemId, values);
      rows.push({ itemId, values });
      calculatedIds.add(itemId);
    }
    reportHistoryCandidates(rows);
    if (rows.length) scheduleView();
    if (job.cursor < job.itemIds.length) {
      setTimeout(() => runJobSlice(job), 0);
      return;
    }
    activeJob = null;
    post({ type: 'done', jobId: job.jobId, calculatedCount: calculatedIds.size });
    drainJobs();
  } catch (error) {
    activeJob = null;
    post({ type: 'error', jobId: job.jobId, message: error instanceof Error ? error.message : 'Calculation failed.' });
    drainJobs();
  }
}

function initialize(request: Extract<WorkerRequest, { type: 'init' }>) {
  context = request.context;
  candidates.clear();
  candidateIdsByMaterial.clear();
  rowValues.clear();
  calculatedIds.clear();
  dirtyIds.clear();
  historyCandidatesReported.clear();
  currentView = null;
  for (const candidate of request.candidates) {
    const itemId = candidate.item.id;
    candidates.set(itemId, candidate);
    for (const material of getFallbackRecipe(itemId)) {
      let ids = candidateIdsByMaterial.get(material.id);
      if (!ids) candidateIdsByMaterial.set(material.id, ids = new Set());
      ids.add(itemId);
    }
  }
  post({ type: 'ready' });
}

function applyContextDelta(request: ContextDeltaPayload) {
  if (!context) return;
  const patch = request.patch;
  let settingsChanged = false;
  if (patch) {
    for (const [key, value] of Object.entries(patch) as Array<[keyof FinderCalculationContext, FinderCalculationContext[keyof FinderCalculationContext]]>) {
      if (key === 'allQuotes' || key === 'marketQuotes' || key === 'buyOrderQuotes' || key === 'history' || key === 'unavailableQuotes') continue;
      if (context[key] !== value) {
        (context as unknown as Record<string, unknown>)[key] = value;
        settingsChanged = true;
      }
    }
  }

  const dataKeys: ContextDataKey[] = ['allQuotes', 'marketQuotes', 'buyOrderQuotes', 'history'];
  const changedItemIds = new Set<string>();
  for (const key of dataKeys) {
    const target = context[key] as Record<string, unknown>;
    for (const [recordKey, value] of request.records?.[key] ?? []) {
      target[recordKey] = value;
      if (key === 'history') {
        const entries = value as HistoryEntry[];
        for (const entry of entries) changedItemIds.add(entry.item_id);
      } else if (key === 'allQuotes' || key === 'marketQuotes') {
        const quote = value as ScopedMarketQuote;
        changedItemIds.add(quote.itemId);
      } else {
        const parsed = JSON.parse(recordKey) as string[];
        if (parsed[0]) changedItemIds.add(parsed[0]);
      }
    }
    for (const recordKey of request.removed?.[key] ?? []) {
      delete target[recordKey];
      if (key === 'history') changedItemIds.add(recordKey.split('::')[1] ?? '');
      else if (key === 'allQuotes' || key === 'marketQuotes' || key === 'buyOrderQuotes') {
        const parsed = JSON.parse(recordKey) as string[];
        const itemId = key === 'buyOrderQuotes' ? parsed[0] : parsed[4];
        if (itemId) changedItemIds.add(itemId);
      }
    }
  }

  if (request.unavailableAdded?.length || request.unavailableRemoved?.length) {
    const unavailable = context.unavailableQuotes as Set<string>;
    for (const key of request.unavailableAdded ?? []) unavailable.add(key);
    for (const key of request.unavailableRemoved ?? []) unavailable.delete(key);
    for (const key of [...(request.unavailableAdded ?? []), ...(request.unavailableRemoved ?? [])]) {
      const quote = context.allQuotes[key] ?? context.marketQuotes[key];
      if (quote) changedItemIds.add(quote.itemId);
      else {
        let itemId = '';
        try { itemId = (JSON.parse(key) as unknown[]).at(-1) as string; } catch { /* ignore malformed unavailable-key */ }
        if (itemId) changedItemIds.add(itemId);
      }
    }
  }

  if (settingsChanged) addDirtyForSettings();
  else for (const itemId of changedItemIds) addDirtyForItem(itemId);
  if (dirtyIds.size) scheduleDirtyRows();
}

function applyDataDelta(request: Extract<WorkerRequest, { type: 'data-delta' }>) {
  if (!context) return;
  const records: Partial<Record<ContextDataKey, Array<[string, unknown]>>> = {};
  const quoteRows: Array<[string, ScopedMarketQuote]> = [];
  for (const [marketCode, cityIndex, quality, itemIndex, value, timestampIndex, sideCode, sourceIndex] of request.quotes ?? []) {
    const market: MarketDestination = marketCode === 0 ? 'royal' : 'blackMarket';
    const city = request.quoteCities?.[cityIndex];
    const itemId = request.quoteItemIds?.[itemIndex];
    const updatedAt = request.quoteTimestamps?.[timestampIndex];
    if (!city || !itemId || !updatedAt) continue;
    const side: ScopedMarketQuote['side'] = sideCode === 0 ? 'sell' : 'buy';
    const source = sourceIndex >= 0 ? request.quoteSources?.[sourceIndex] : undefined;
    const quote: ScopedMarketQuote = { server: context.server, market, city, quality, itemId, value, updatedAt, side, ...(source ? { source } : {}) };
    quoteRows.push([makeMarketPriceKey(context.server, market, city, quality, itemId), quote]);
  }
  if (quoteRows.length) records.allQuotes = quoteRows;
  if (request.buyOrders?.length) records.buyOrderQuotes = request.buyOrders.map(([itemId, city, quality, value, updatedAt]) => [JSON.stringify([itemId, city, quality]), { value, updatedAt }]);
  if (request.history?.length) records.history = request.history.map((entry) => [`${context!.server}::${entry.item_id}::${entry.location}::${entry.quality}`, mergeHistoryEntry(context!.history[`${context!.server}::${entry.item_id}::${entry.location}::${entry.quality}`] ?? [], entry)]);
  const quoteKeys = quoteRows.map(([key]) => key);

  applyContextDelta({
    patch: {},
    ...(Object.keys(records).length ? { records } : {}),
    ...(request.removedQuotes?.length ? { removed: { allQuotes: request.removedQuotes } } : {}),
    ...(request.unavailableAdded?.length ? { unavailableAdded: request.unavailableAdded } : {}),
    ...((request.unavailableRemoved?.length || quoteKeys.length) ? { unavailableRemoved: [...new Set([...(request.unavailableRemoved ?? []), ...quoteKeys])] } : {}),
  });
}

function mergeHistoryEntry(existing: HistoryEntry[], entry: HistoryEntry): HistoryEntry[] {
  const points = new Map<string, HistoryEntry['data'][number]>();
  for (const point of [...(existing[0]?.data ?? []), ...(entry.data ?? [])]) points.set(point.timestamp, point);
  return [{ ...entry, data: [...points.values()].sort((left, right) => left.timestamp.localeCompare(right.timestamp)) }];
}

function reportHistoryCandidates(rows: Array<{ itemId: string; values: FinderRowValues }>) {
  if (!context) return;
  const quality = typeof context.quality === 'number' ? context.quality : 1;
  const needed: HistoryCandidate[] = [];
  for (const { itemId, values } of rows) {
    if (!values.complete || values.salePrice === null || values.salePrice <= 0 || values.profit <= 0 || !values.market || !values.saleCity) continue;
    const key = `${context.server}::${itemId}::${values.saleCity}::${quality}`;
    if (context.history[key]?.length || historyCandidatesReported.has(key)) continue;
    historyCandidatesReported.add(key);
    needed.push({ server: context.server, itemId, city: values.saleCity, quality, profit: values.profit });
  }
  if (needed.length) post({ type: 'history-candidates', candidates: needed.sort((left, right) => right.profit - left.profit) });
}

function normalizeSearch(value: string) {
  return value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

function renderView(view: ViewSettings) {
  if (!context) return;
  const query = normalizeSearch(view.query);
  const filtered: Array<{ itemId: string; values: FinderRowValues }> = [];
  let profitableCount = 0;
  for (const [itemId, values] of rowValues) {
    const candidate = candidates.get(itemId);
    if (!candidate) continue;
    if (values.profitable) profitableCount += 1;
    if (query && !candidate.searchText.includes(query)) continue;
    if (view.category !== 'all' && candidate.categoryId !== view.category) continue;
    if (view.tier !== null && candidate.tier !== view.tier) continue;
    if (view.enchant !== null && candidate.enchant !== view.enchant) continue;
    if (view.specializedOnly && getCraftingSpecBonus(candidate.item, context.activeSpecs).directItemLevel <= 0) continue;
    if (values.soldPerDay !== null && values.soldPerDay < view.minimumSold) continue;
    if (view.sellDestination === 'royal' && values.market !== 'royal') continue;
    if (view.sellDestination === 'blackMarket' && values.market !== 'blackMarket') continue;
    filtered.push({ itemId, values });
  }

  const hiddenRowCount = view.onlyVerified ? filtered.filter(({ values }) => !isVerifiedFinderRow(values)).length : 0;
  const eligible = view.onlyVerified ? filtered.filter(({ values }) => isVerifiedFinderRow(values)) : filtered;
  eligible.sort((left, right) => {
    const a = left.values;
    const b = right.values;
    if (!view.onlyVerified && view.sortBy === 'profit') {
      const verificationOrder = compareVerifiedRowsFirst(a, b);
      if (verificationOrder) return verificationOrder;
    }
    let comparison = 0;
    if (view.sortBy === 'potential') comparison = (calculateDailyPotential(a.profit, a.soldUnitsInWindow, a.salesWindowDays) ?? -Infinity) - (calculateDailyPotential(b.profit, b.soldUnitsInWindow, b.salesWindowDays) ?? -Infinity);
    else if (view.sortBy === 'margin') comparison = a.margin - b.margin;
    else if (view.sortBy === 'sold') comparison = (a.soldPerDay ?? -1) - (b.soldPerDay ?? -1);
    else if (view.sortBy === 'materials') comparison = a.materialCost - b.materialCost;
    else if (view.sortBy === 'sale') comparison = (a.salePrice ?? -1) - (b.salePrice ?? -1);
    else if (view.sortBy === 'focus') comparison = a.focusCost - b.focusCost;
    else if (view.sortBy === 'market') comparison = String(a.market ?? '').localeCompare(String(b.market ?? ''));
    else comparison = a.profit - b.profit;
    return (view.sortDirection === 'desc' ? -comparison : comparison) || b.profit - a.profit;
  });

  const liveLimited = view.limit === 0 ? eligible : eligible.slice(0, view.limit);
  const topRow = liveLimited.find(({ values }) => values.profitable && isVerifiedFinderRow(values)) ?? null;
  const intentKey = JSON.stringify([view.query, view.category, view.tier, view.enchant, view.specializedOnly, view.minimumSold, view.onlyVerified, view.sellDestination, view.sortBy, view.sortDirection, view.limit]);
  let visibleEligible = eligible;
  if (freezeViewRequested) {
    if (!frozenOrder || frozenIntentKey !== intentKey) {
      if (eligible.length > 0) {
        frozenOrder = eligible.map(({ itemId }) => itemId);
        frozenIntentKey = intentKey;
      } else {
        frozenOrder = null;
        frozenIntentKey = intentKey;
      }
      pendingListChangeCount = 0;
    } else {
      const frozenPositions = new Map(frozenOrder.map((itemId, index) => [itemId, index]));
      const livePositions = new Map(eligible.map(({ itemId }, index) => [itemId, index]));
      let changed = 0;
      for (const [index, { itemId }] of eligible.entries()) {
        const frozenIndex = frozenPositions.get(itemId);
        if (frozenIndex === undefined || frozenIndex !== index) changed += 1;
      }
      for (const itemId of frozenOrder) if (!livePositions.has(itemId)) changed += 1;
      pendingListChangeCount = changed;
      visibleEligible = frozenOrder.flatMap((itemId) => {
        const values = rowValues.get(itemId);
        return values ? [{ itemId, values }] : [];
      });
    }
  } else {
    frozenOrder = null;
    frozenIntentKey = '';
    pendingListChangeCount = 0;
  }
  const limited = view.limit === 0 ? visibleEligible : visibleEligible.slice(0, view.limit);
  const expandedRowIndex = view.expandedRowId ? limited.findIndex(({ itemId }) => itemId === view.expandedRowId) : -1;
  const logicalScrollTop = expandedRowIndex >= 0 && view.scrollTop > expandedRowIndex * ROW_HEIGHT
    ? view.scrollTop - EXPANDED_DETAIL_HEIGHT
    : view.scrollTop;
  const visibleCount = Math.max(8, Math.ceil(view.viewportHeight / ROW_HEIGHT) + WINDOW_OVERSCAN * 2);
  const startIndex = Math.min(
    Math.max(0, Math.floor(logicalScrollTop / ROW_HEIGHT) - WINDOW_OVERSCAN),
    Math.max(0, limited.length - visibleCount),
  );
  post({
    type: 'view',
    viewId: view.viewId,
    rows: limited.slice(startIndex, startIndex + visibleCount),
    rowCount: visibleEligible.length,
    hiddenRowCount,
    profitableCount,
    pendingChanges: pendingListChangeCount,
    startIndex,
    expandedRowIndex,
    topRow,
  });
}

function scheduleView(delay = DIRTY_DEBOUNCE_MS) {
  if (viewTimer !== undefined) clearTimeout(viewTimer);
  viewTimer = setTimeout(() => {
    viewTimer = undefined;
    if (currentView) renderView(currentView);
  }, delay);
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;
  if (request.type === 'init') {
    initialize(request);
    return;
  }
  if (request.type === 'context-delta') {
    applyContextDelta(request);
    return;
  }
  if (request.type === 'data-delta') {
    applyDataDelta(request);
    return;
  }
  if (request.type === 'apply-view-updates') {
    frozenOrder = null;
    frozenIntentKey = '';
    pendingListChangeCount = 0;
    if (currentView) renderView(currentView);
    return;
  }
  if (request.type === 'view') {
    if (freezeViewRequested !== request.view.freezeList) {
      freezeViewRequested = request.view.freezeList;
      frozenOrder = null;
      frozenIntentKey = '';
      pendingListChangeCount = 0;
    }
    currentView = request.view;
    if (viewTimer !== undefined) clearTimeout(viewTimer);
    viewTimer = undefined;
    renderView(request.view);
    return;
  }
  if (request.type === 'cancel') {
    cancelledJobs.add(request.jobId);
    return;
  }
  if (!context) {
    post({ type: 'error', jobId: request.jobId, message: 'Calculation worker is not initialized.' });
    return;
  }
  cancelledJobs.delete(request.jobId);
  queuedJobs.push({ jobId: request.jobId, itemIds: request.itemIds, cursor: 0 });
  drainJobs();
};
