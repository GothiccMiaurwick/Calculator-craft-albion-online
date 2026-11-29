import type { HistoryEntry, MarketPrice } from './api';
import type { Server } from './items';

const DATABASE_NAME = 'mochi-market-cache';
const DATABASE_VERSION = 1;
const PRICE_STORE = 'prices';
const HISTORY_STORE = 'history';
let databasePromise: Promise<IDBDatabase | null> | null = null;

interface CachedPrice {
  key: string;
  server: Server;
  row: MarketPrice;
  cachedAt: number;
}

interface CachedHistory {
  key: string;
  server: Server;
  entry: HistoryEntry;
  cachedAt: number;
}

export interface BrowserMarketSnapshot {
  prices: MarketPrice[];
  history: HistoryEntry[];
  cachedAt: number | null;
}

function openDatabase(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (databasePromise) return databasePromise;

  databasePromise = new Promise((resolve) => {
    let settled = false;
    const finish = (database: IDBDatabase | null) => {
      if (settled) return;
      settled = true;
      resolve(database);
    };
    try {
      const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(PRICE_STORE)) {
          const store = database.createObjectStore(PRICE_STORE, { keyPath: 'key' });
          store.createIndex('server', 'server', { unique: false });
        }
        if (!database.objectStoreNames.contains(HISTORY_STORE)) {
          const store = database.createObjectStore(HISTORY_STORE, { keyPath: 'key' });
          store.createIndex('server', 'server', { unique: false });
        }
      };
      request.onsuccess = () => {
        request.result.onversionchange = () => {
          request.result.close();
          databasePromise = null;
        };
        finish(request.result);
      };
      request.onerror = () => {
        databasePromise = null;
        finish(null);
      };
      request.onblocked = () => {
        databasePromise = null;
        finish(null);
      };
    } catch {
      databasePromise = null;
      finish(null);
    }
  });
  return databasePromise!;
}

function readByServer<T>(database: IDBDatabase, storeName: string, server: Server): Promise<T[]> {
  return new Promise((resolve, reject) => {
    try {
      const transaction = database.transaction(storeName, 'readonly');
      const request = transaction.objectStore(storeName).index('server').getAll(server);
      request.onsuccess = () => resolve(request.result as T[]);
      request.onerror = () => reject(request.error);
    } catch (error) {
      reject(error);
    }
  });
}

function readByItemIds<T>(database: IDBDatabase, storeName: string, server: Server, itemIds: readonly string[]): Promise<T[]> {
  const store = database.transaction(storeName, 'readonly').objectStore(storeName);
  const uniqueIds = [...new Set(itemIds)];
  return Promise.all(uniqueIds.map((itemId) => new Promise<T[]>((resolve, reject) => {
    try {
      // Cache primary keys are JSON tuples [server, itemId, ...]. A key range
      // retrieves just this item's city/quality rows without scanning the full DB.
      const prefix = `${JSON.stringify([server, itemId]).slice(0, -1)},`;
      const request = store.getAll(IDBKeyRange.bound(prefix, `${prefix}\uffff`));
      request.onsuccess = () => resolve(request.result as T[]);
      request.onerror = () => reject(request.error);
    } catch (error) {
      reject(error);
    }
  }))).then((batches) => batches.flat());
}

const inFlightSnapshotReads = new Map<string, Promise<BrowserMarketSnapshot>>();

export function readBrowserMarketSnapshot(server: Server, itemIds?: readonly string[]): Promise<BrowserMarketSnapshot> {
  const readKey = JSON.stringify([server, itemIds ? [...new Set(itemIds)].sort() : null]);
  const existing = inFlightSnapshotReads.get(readKey);
  if (existing) return existing;

  const snapshotPromise = readBrowserMarketSnapshotUnshared(server, itemIds);
  inFlightSnapshotReads.set(readKey, snapshotPromise);
  void snapshotPromise.finally(() => {
    if (inFlightSnapshotReads.get(readKey) === snapshotPromise) inFlightSnapshotReads.delete(readKey);
  }).catch(() => undefined);
  return snapshotPromise;
}

async function readBrowserMarketSnapshotUnshared(server: Server, itemIds?: readonly string[]): Promise<BrowserMarketSnapshot> {
  const database = await openDatabase();
  if (!database) return { prices: [], history: [], cachedAt: null };
  const [priceRecords, historyRecords] = await Promise.all([
    itemIds
      ? readByItemIds<CachedPrice>(database, PRICE_STORE, server, itemIds)
      : readByServer<CachedPrice>(database, PRICE_STORE, server),
    itemIds
      ? readByItemIds<CachedHistory>(database, HISTORY_STORE, server, itemIds)
      : readByServer<CachedHistory>(database, HISTORY_STORE, server),
  ]);
  const snapshot = {
    prices: priceRecords.map((record) => record.row),
    history: historyRecords.map((record) => record.entry),
    cachedAt: [...priceRecords, ...historyRecords].reduce<number | null>((latest, record) => (
      latest === null || record.cachedAt > latest ? record.cachedAt : latest
    ), null),
  };
  return snapshot;
}

export async function writeBrowserMarketSnapshot(
  server: Server,
  prices: MarketPrice[],
  history: HistoryEntry[],
): Promise<void> {
  if (prices.length === 0 && history.length === 0) return;
  const database = await openDatabase();
  if (!database) return;
  const transaction = database.transaction([PRICE_STORE, HISTORY_STORE], 'readwrite');
  const now = Date.now();
  const priceStore = transaction.objectStore(PRICE_STORE);
  for (const row of prices) {
    priceStore.put({
      key: JSON.stringify([server, row.item_id, row.city, row.quality]),
      server,
      row,
      cachedAt: now,
    } satisfies CachedPrice);
  }
  const historyStore = transaction.objectStore(HISTORY_STORE);
  for (const entry of history) {
    historyStore.put({
      key: JSON.stringify([server, entry.item_id, entry.location, entry.quality]),
      server,
      entry,
      cachedAt: now,
    } satisfies CachedHistory);
  }
  await new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}
