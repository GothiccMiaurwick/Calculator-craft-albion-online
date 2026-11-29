type MarketRequestOptions = {
  fetcher?: typeof fetch;
  wait?: (milliseconds: number) => Promise<void>;
  onRateLimitRetry?: (waitMilliseconds: number) => void;
};

export class MarketRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryAfter?: string,
  ) {
    super(message);
    this.name = 'MarketRequestError';
  }
}

export function retryAfterMilliseconds(header: string | null, now = Date.now()): number {
  if (!header) return 2_000;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * 1_000);
  const date = Date.parse(header);
  return Number.isFinite(date) ? Math.max(0, date - now) : 2_000;
}

const sleep = (milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

/** Makes one retry after 429 and uses the provider's Retry-After value when supplied. */
export async function fetchMarketJson<T>(url: string, options: MarketRequestOptions = {}): Promise<T> {
  const fetcher = options.fetcher ?? fetch;
  const wait = options.wait ?? sleep;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const response = await fetcher(url, { cache: 'no-store' });
    if (response.status === 429 && attempt === 0) {
      const delay = retryAfterMilliseconds(response.headers.get('Retry-After'));
      options.onRateLimitRetry?.(delay);
      await wait(delay);
      continue;
    }
    if (!response.ok) {
      const retryAfter = response.headers.get('Retry-After') ?? undefined;
      if (response.status === 429) {
        throw new MarketRequestError('Market API rate limit persisted after retry.', 429, retryAfter);
      }
      throw new MarketRequestError(`Market API error: ${response.status}`, response.status, retryAfter);
    }

    const body = await response.text();
    if (!body.trim()) return [] as T;
    return JSON.parse(body) as T;
  }

  throw new MarketRequestError('Market API rate limit persisted after retry.', 429);
}
