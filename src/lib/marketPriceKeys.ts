import type { Server } from './items';

export type MarketDestination = 'royal' | 'blackMarket';

export interface ScopedMarketQuote {
  server: Server;
  market: MarketDestination;
  city: string;
  quality: number;
  itemId: string;
  value: number;
  updatedAt: string;
  side: 'sell' | 'buy' | 'history';
  source?: string;
}

export type ScopedMarketQuotes = Record<string, ScopedMarketQuote>;

export function makeMarketPriceKey(
  server: Server,
  market: MarketDestination,
  city: string,
  quality: number,
  itemId: string,
) {
  return JSON.stringify([server, market, city, quality, itemId]);
}

export function isServer(value: unknown): value is Server {
  return value === 'west' || value === 'east' || value === 'europe';
}

export function normalizeScopedMarketQuotes(value: unknown): ScopedMarketQuotes {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const result: ScopedMarketQuotes = {};
  for (const [key, raw] of Object.entries(value)) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const quote = raw as Partial<ScopedMarketQuote>;
    if (!isServer(quote.server)
      || (quote.market !== 'royal' && quote.market !== 'blackMarket')
      || typeof quote.city !== 'string' || !quote.city
      || !Number.isInteger(quote.quality) || (quote.quality ?? 0) < 1 || (quote.quality ?? 0) > 5
      || typeof quote.itemId !== 'string' || !quote.itemId
      || typeof quote.value !== 'number' || !Number.isFinite(quote.value) || quote.value <= 0
      || typeof quote.updatedAt !== 'string' || !quote.updatedAt
      || (quote.side !== 'sell' && quote.side !== 'buy' && quote.side !== 'history')) continue;
    if (key !== makeMarketPriceKey(quote.server, quote.market, quote.city, quote.quality as number, quote.itemId)) continue;
    result[key] = quote as ScopedMarketQuote;
  }
  return result;
}
