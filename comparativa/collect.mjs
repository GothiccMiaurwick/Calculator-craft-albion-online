import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const sample = JSON.parse(await readFile(path.join(root, 'muestra.json'), 'utf8'));
const args = process.argv.slice(2);
function option(name, fallback) {
  const index = args.indexOf(name);
  return index < 0 ? fallback : Number(args[index + 1]);
}
const durationMinutes = option('--duration-minutes', 0);
const intervalMinutes = option('--interval-minutes', 5);
const pagesArg = args.indexOf('--pages');
const pagesPath = pagesArg >= 0 ? path.resolve(process.cwd(), args[pagesArg + 1]) : path.join(root, 'observaciones-paginas.template.json');
if (durationMinutes < 0 || intervalMinutes <= 0) throw new Error('Duración y frecuencia deben ser positivas.');
if (durationMinutes && durationMinutes % intervalMinutes !== 0) throw new Error('La duración debe ser múltiplo de la frecuencia.');

const host = {
  west: 'west.albion-online-data.com',
  east: 'east.albion-online-data.com',
  europe: 'europe.albion-online-data.com',
}[sample.server];
if (!host) throw new Error(`Servidor no reconocido: ${sample.server}`);

const outDir = path.join(root, 'raw');
await mkdir(outDir, { recursive: true });
const pageInput = JSON.parse(await readFile(pagesPath, 'utf8'));
const runId = new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-');
const snapshots = [];
const cycles = durationMinutes ? Math.floor(durationMinutes / intervalMinutes) + 1 : 1;
const encodedIds = sample.itemIds.map(encodeURIComponent).join(',');
const params = new URLSearchParams({ locations: sample.locations.join(','), qualities: sample.qualities.join(',') });
const url = `https://${host}/api/v2/stats/prices/${encodedIds}.json?${params}`;
if (url.length > 4000) throw new Error(`La URL de la muestra es demasiado larga (${url.length}); reduce el lote.`);

for (let i = 0; i < cycles; i += 1) {
  const startedAt = new Date();
  try {
    const response = await fetch(url, { headers: { accept: 'application/json', 'user-agent': 'MochiCraft-Price-Comparison/1.0' }, signal: AbortSignal.timeout(30_000) });
    const bodyText = await response.text();
    let rows;
    try { rows = JSON.parse(bodyText); } catch { rows = null; }
    const snapshot = {
      runId, sampleSize: sample.itemIds.length, server: sample.server, region: sample.region,
      requestedAt: startedAt.toISOString(), completedAt: new Date().toISOString(), status: response.status,
      source: `https://${host}/api/v2/stats/prices/`,
      rows: Array.isArray(rows) ? rows : null,
      error: Array.isArray(rows) ? undefined : `Respuesta no JSON/lista; body prefix: ${bodyText.slice(0, 300)}`,
    };
    snapshots.push(snapshot);
    console.log(`${i + 1}/${cycles}: HTTP ${response.status}; ${Array.isArray(rows) ? rows.length : 0} filas; ${snapshot.completedAt}`);
  } catch (error) {
    snapshots.push({ runId, sampleSize: sample.itemIds.length, server: sample.server, region: sample.region, requestedAt: startedAt.toISOString(), status: null, rows: null, error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) });
    console.error(`${i + 1}/${cycles}: petición fallida — ${snapshots.at(-1).error}`);
  }

  if (i + 1 < cycles) await new Promise((resolve) => setTimeout(resolve, intervalMinutes * 60_000));
}

const successful = snapshots.filter((snapshot) => Array.isArray(snapshot.rows));
const latest = successful.at(-1);
const now = latest ? Date.parse(latest.completedAt) : Date.now();
const validRows = latest?.rows ?? [];
const rowAges = validRows.map((row) => {
  const stamps = [];
  if (Number(row.sell_price_min) > 0) stamps.push(parseTimestamp(row.sell_price_min_date));
  if (Number(row.buy_price_max) > 0) stamps.push(parseTimestamp(row.buy_price_max_date));
  const valid = stamps.filter((stamp) => stamp !== null);
  return valid.length ? Math.max(0, now - Math.max(...valid)) : null;
});
const rowsWithOrders = rowAges.filter((age) => age !== null);
const distribution = {
  returnedRows: validRows.length,
  rowsWithOrders: rowsWithOrders.length,
  rowsWithoutOrdersOrTimestamps: rowAges.length - rowsWithOrders.length,
  rowsWithOrdersUnder15mPct: pct(rowsWithOrders.filter((age) => age < 15 * 60_000).length, rowsWithOrders.length),
  rowsWithOrdersUnder1hPct: pct(rowsWithOrders.filter((age) => age < 60 * 60_000).length, rowsWithOrders.length),
  rowsWithOrdersUnder24hPct: pct(rowsWithOrders.filter((age) => age < 24 * 60 * 60_000).length, rowsWithOrders.length),
  rowsWithOrdersOver24hPct: pct(rowsWithOrders.filter((age) => age >= 24 * 60 * 60_000).length, rowsWithOrders.length),
  noPriceRowPct: pct(rowAges.length - rowsWithOrders.length, rowAges.length),
};
const changedRows = changedBetweenSnapshots(successful);
const priceComparisons = comparePageObservations(pageInput.observations ?? [], validRows, latest?.completedAt);
const changedIntervals = changedRows.map((entry) => entry.minutesSincePriorChange).filter(Number.isFinite);
const report = {
  schemaVersion: 1, runId, createdAt: new Date().toISOString(), sample,
  collection: { durationMinutes, intervalMinutes: durationMinutes ? intervalMinutes : null, requestedCycles: cycles, successfulCycles: successful.length },
  priceAgeDistribution: distribution,
  priceChanges: {
    events: changedRows.length,
    meanMinutesBetweenChanges: changedIntervals.length ? Number((changedIntervals.reduce((sum, age) => sum + age, 0) / changedIntervals.length).toFixed(2)) : null,
    eventsByItemCity: changedRows,
  },
  pagePriceComparisons: priceComparisons,
  snapshots,
};
const destination = path.join(outDir, `${runId}.json`);
await writeFile(destination, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(`\nGuardado: ${path.relative(process.cwd(), destination)}`);
console.log(JSON.stringify({ distribution, priceChangeEvents: changedRows.length, meanMinutesBetweenChanges: changedIntervals.length ? Number((changedIntervals.reduce((sum, age) => sum + age, 0) / changedIntervals.length).toFixed(2)) : null, pagePriceComparisons: priceComparisons.length }, null, 2));
if (successful.length === 0) process.exitCode = 2;

function pct(part, total) { return total ? Number((part * 100 / total).toFixed(2)) : null; }
function parseTimestamp(stamp) {
  if (!stamp || String(stamp).startsWith('0001-')) return null;
  const value = String(stamp);
  const time = Date.parse(/(?:Z|[+-]\d\d:?\d\d)$/i.test(value) ? value : `${value}Z`);
  return Number.isFinite(time) && time >= Date.UTC(2000, 0, 1) ? time : null;
}
function changedBetweenSnapshots(entries) {
  const lastValue = new Map();
  const lastChangeAt = new Map();
  const differences = [];
  for (const snapshot of entries) for (const row of snapshot.rows) {
    const key = `${row.item_id}|${row.city}|${row.quality}`;
    const current = { sell: Number(row.sell_price_min) || 0, buy: Number(row.buy_price_max) || 0 };
    const previous = lastValue.get(key);
    if (previous && (previous.sell !== current.sell || previous.buy !== current.buy)) {
      const lastAt = lastChangeAt.get(key);
      differences.push({ key, previous, current, timestamp: snapshot.completedAt, minutesSincePriorChange: lastAt ? (Date.parse(snapshot.completedAt) - Date.parse(lastAt)) / 60_000 : null });
      lastChangeAt.set(key, snapshot.completedAt);
    }
    lastValue.set(key, current);
  }
  return differences;
}
function comparePageObservations(observations, rows, snapshotAt) {
  const lookup = new Map(rows.map((row) => [`${row.item_id}|${row.city}|${row.quality}`, row]));
  return observations.flatMap((observation) => {
    if (!Number.isFinite(Number(observation.price)) || !observation.capturedAt) return [];
    const api = lookup.get(`${observation.item_id}|${observation.city}|${observation.quality}`);
    const field = observation.priceBasis === 'buy_price_max' ? 'buy_price_max' : 'sell_price_min';
    if (!api || !(Number(api[field]) > 0)) return [{ ...observation, comparison: 'api_missing' }];
    const pagePrice = Number(observation.price);
    const apiPrice = Number(api[field]);
    return [{
      page: observation.page, url: observation.url, item_id: observation.item_id, city: observation.city, quality: observation.quality,
      pagePrice, apiField: field, apiPrice, absoluteDifference: Math.abs(pagePrice - apiPrice),
      percentDifference: apiPrice ? Number((Math.abs(pagePrice - apiPrice) * 100 / apiPrice).toFixed(4)) : null,
      pageCapturedAt: observation.capturedAt, apiTimestamp: api[field === 'buy_price_max' ? 'buy_price_max_date' : 'sell_price_min_date'],
      apiSnapshotAt: snapshotAt, sampleTimeSkewMinutes: Math.abs(Date.parse(observation.capturedAt) - Date.parse(snapshotAt)) / 60_000,
      screenshot: observation.screenshot ?? null, notes: observation.notes ?? '',
    }];
  });
}
