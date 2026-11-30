import { calculateFinderRowValues, type FinderCalculationContext, type FinderRowValues } from '../lib/profitFinderCalculation';
import { getFallbackRecipe } from '../lib/fallbacks';
import type { HistoryEntry } from '../lib/api';
import type { ScopedMarketQuote } from '../lib/marketPriceKeys';
import { makeMarketPriceKey, type MarketDestination } from '../lib/marketPriceKeys';
import type { AlbionItem } from '../lib/items';

type CandidateSeed = { item: AlbionItem; tier: number; enchant: number };
type ContextDataKey = 'allQuotes' | 'marketQuotes' | 'buyOrderQuotes' | 'history';
type ContextDeltaPayload = { patch?: Partial<FinderCalculationContext>; records?: Partial<Record<ContextDataKey, Array<[string, unknown]>>>; removed?: Partial<Record<ContextDataKey, string[]>>; unavailableAdded?: string[]; unavailableRemoved?: string[] };
type WorkerRequest =
  | { type: 'init'; context: FinderCalculationContext; candidates: CandidateSeed[] }
  | { type: 'context-delta'; patch: Partial<FinderCalculationContext> }
  | { type: 'data-delta'; quotes?: Array<[0 | 1, number, number, number, number, number, 0 | 1, number]>; quoteItemIds?: string[]; quoteCities?: string[]; quoteTimestamps?: string[]; quoteSources?: string[]; buyOrders?: Array<[string, string, number, number, string]>; history?: HistoryEntry[]; removedQuotes?: string[]; unavailableAdded?: string[]; unavailableRemoved?: string[] }
  | { type: 'calculate'; jobId: string; itemIds: string[] }
  | { type: 'cancel'; jobId: string };
type WorkerResponse =
  | { type: 'ready' }
  | { type: 'rows'; jobId: string; rows: Array<{ itemId: string; values: FinderRowValues }> }
  | { type: 'updates'; rows: Array<{ itemId: string; values: FinderRowValues }> }
  | { type: 'done'; jobId: string }
  | { type: 'error'; jobId: string; message: string };
type CalculationJob = { jobId: string; itemIds: string[]; cursor: number };

const RESULT_BATCH_SIZE = 1000;
const DIRTY_DEBOUNCE_MS = 500;
const WORKER_SLICE_MS = 20;

let context: FinderCalculationContext | null = null;
const candidates = new Map<string, CandidateSeed>();
const candidateIdsByMaterial = new Map<string, Set<string>>();
const calculatedIds = new Set<string>();
const cancelledJobs = new Set<string>();
const queuedJobs: CalculationJob[] = [];
const dirtyIds = new Set<string>();
let activeJob: CalculationJob | null = null;
let dirtyTimer: ReturnType<typeof setTimeout> | undefined;

function post(message: WorkerResponse) {
  self.postMessage(message);
}

function postRows(type: 'rows' | 'updates', jobId: string | undefined, rows: Array<{ itemId: string; values: FinderRowValues }>) {
  for (let index = 0; index < rows.length; index += RESULT_BATCH_SIZE) {
    const batch = rows.slice(index, index + RESULT_BATCH_SIZE);
    if (type === 'rows' && jobId) post({ type, jobId, rows: batch });
    else if (type === 'updates') post({ type, rows: batch });
  }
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
        rows.push({ itemId, values: calculateFinderRowValues(candidate, context!) });
      }
      if (rows.length) postRows('updates', undefined, rows);
      if (cursor < itemIds.length) setTimeout(runSlice, 0);
      else if (dirtyIds.size) scheduleDirtyRows();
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
    post({ type: 'done', jobId: next.jobId });
  }
  if (dirtyIds.size) scheduleDirtyRows();
}

function runJobSlice(job: CalculationJob) {
  if (cancelledJobs.has(job.jobId)) {
    cancelledJobs.delete(job.jobId);
    activeJob = null;
    post({ type: 'done', jobId: job.jobId });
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
      rows.push({ itemId, values: calculateFinderRowValues(candidate, context!) });
      calculatedIds.add(itemId);
    }
    if (rows.length) postRows('rows', job.jobId, rows);
    if (job.cursor < job.itemIds.length) {
      setTimeout(() => runJobSlice(job), 0);
      return;
    }
    activeJob = null;
    post({ type: 'done', jobId: job.jobId });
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
  calculatedIds.clear();
  dirtyIds.clear();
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
