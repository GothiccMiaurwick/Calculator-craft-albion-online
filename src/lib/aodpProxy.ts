type AodpProxyResult = {
  status: number;
  body: unknown;
  retryAfter?: string;
  cached: boolean;
};

type ProxyOptions = {
  fetcher?: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
};

const CACHE_TTL_MS = 3 * 60_000;
const MAX_CACHE_ENTRIES = 500;
const responseCache = new Map<string, { expiresAt: number; body: unknown }>();

export async function requestAodpJson(url: string, options: ProxyOptions = {}): Promise<AodpProxyResult> {
  const now = options.now ?? Date.now;
  const cached = responseCache.get(url);
  if (cached && cached.expiresAt > now()) {
    return { status: 200, body: cached.body, cached: true };
  }
  if (cached) responseCache.delete(url);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 10_000);

  try {
    const response = await (options.fetcher ?? fetch)(url, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: controller.signal,
    });

    if (response.status === 429) {
      const retryAfter = response.headers.get('Retry-After') ?? undefined;
      return {
        status: 429,
        body: { error: 'AODP rate limit reached. Please retry after the indicated delay.' },
        retryAfter,
        cached: false,
      };
    }

    if (!response.ok) {
      return { status: 502, body: { error: 'Market data provider is unavailable. Please try again.' }, cached: false };
    }

    let body: unknown = [];
    const text = await response.text();
    if (text.trim()) {
      try {
        body = JSON.parse(text);
      } catch {
        return { status: 502, body: { error: 'Market data provider returned an invalid response.' }, cached: false };
      }
    }

    responseCache.delete(url);
    responseCache.set(url, { expiresAt: now() + CACHE_TTL_MS, body });
    while (responseCache.size > MAX_CACHE_ENTRIES) {
      const oldestKey = responseCache.keys().next().value;
      if (oldestKey === undefined) break;
      responseCache.delete(oldestKey);
    }

    return { status: 200, body, cached: false };
  } catch (error) {
    const timedOut = controller.signal.aborted || (error instanceof Error && error.name === 'AbortError');
    return {
      status: timedOut ? 504 : 502,
      body: { error: timedOut ? 'Market data provider timed out. Please try again.' : 'Market data provider is unavailable. Please try again.' },
      cached: false,
    };
  } finally {
    clearTimeout(timeout);
  }
}

export function clearAodpResponseCacheForTests() {
  responseCache.clear();
}
