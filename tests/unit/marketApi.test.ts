import assert from 'node:assert/strict';
import test from 'node:test';
import { clearAodpResponseCacheForTests, requestAodpJson } from '../../src/lib/aodpProxy';
import { fetchMarketJson, retryAfterMilliseconds } from '../../src/lib/marketRequest';

test('429 propaga Retry-After y el cliente espera ese tiempo antes de reintentar', async () => {
  clearAodpResponseCacheForTests();
  const upstream = await requestAodpJson('https://aodp.test/prices', {
    fetcher: async () => new Response('', { status: 429, headers: { 'Retry-After': '3' } }),
  });
  assert.equal(upstream.status, 429);
  assert.equal(upstream.retryAfter, '3');

  const delays: number[] = [];
  const retryNotices: number[] = [];
  let requests = 0;
  const data = await fetchMarketJson<Array<{ price: number }>>('/api/proxy/prices', {
    fetcher: async () => {
      requests += 1;
      return requests === 1
        ? new Response('', { status: 429, headers: { 'Retry-After': '3' } })
        : Response.json([{ price: 321 }]);
    },
    wait: async (delay) => { delays.push(delay); },
    onRateLimitRetry: (delay) => { retryNotices.push(delay); },
  });
  assert.deepEqual(data, [{ price: 321 }]);
  assert.equal(requests, 2);
  assert.deepEqual(delays, [3_000]);
  assert.deepEqual(retryNotices, [3_000]);
});

test('proxy devuelve 504 ante timeout y no cachea el error', async () => {
  clearAodpResponseCacheForTests();
  const result = await requestAodpJson('https://aodp.test/history', {
    timeoutMs: 5,
    fetcher: (_input, init) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
    }),
  });
  assert.equal(result.status, 504);
  assert.deepEqual(result.body, { error: 'Market data provider timed out. Please try again.' });
  assert.equal(result.cached, false);
});

test('respuesta vacía válida se convierte en lista vacía y se cachea brevemente', async () => {
  clearAodpResponseCacheForTests();
  let calls = 0;
  const fetcher: typeof fetch = async () => {
    calls += 1;
    return new Response('', { status: 200 });
  };
  const first = await requestAodpJson('https://aodp.test/prices-empty', { fetcher });
  const second = await requestAodpJson('https://aodp.test/prices-empty', { fetcher });
  assert.equal(first.status, 200);
  assert.deepEqual(first.body, []);
  assert.equal(second.cached, true);
  assert.equal(calls, 1);

  const clientResult = await fetchMarketJson<unknown[]>('/api/proxy/history', {
    fetcher: async () => new Response('', { status: 200 }),
  });
  assert.deepEqual(clientResult, []);
});

test('Retry-After acepta segundos, fecha HTTP y valor inválido', () => {
  assert.equal(retryAfterMilliseconds('2'), 2_000);
  assert.equal(retryAfterMilliseconds(new Date(3_000).toUTCString(), 1_000), 2_000);
  assert.equal(retryAfterMilliseconds('invalid'), 2_000);
  assert.equal(retryAfterMilliseconds(null), 2_000);
});
