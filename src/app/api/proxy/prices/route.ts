import { NextRequest, NextResponse } from 'next/server';
import { requestAodpJson } from '@/lib/aodpProxy';
import { validateMarketProxyParams } from '@/lib/marketProxyValidation';

const BASE_URLS: Record<string, string> = {
  west: 'https://west.albion-online-data.com',
  east: 'https://east.albion-online-data.com',
  europe: 'https://europe.albion-online-data.com',
};

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const ids = searchParams.get('ids');
  const server = (searchParams.get('server') ?? 'west').trim().toLowerCase();
  const locations = searchParams.get('locations') || 'Caerleon';
  const qualities = searchParams.get('qualities') || '1,2,3,4';

  const validationError = validateMarketProxyParams(searchParams, ['ids', 'server', 'locations', 'qualities']);
  if (validationError) {
    return NextResponse.json({ error: validationError }, { status: 400 });
  }
  if (!Object.hasOwn(BASE_URLS, server)) {
    return NextResponse.json({ error: 'Unsupported market region.' }, { status: 400 });
  }

  const baseUrl = BASE_URLS[server];
  const url = `${baseUrl}/api/v2/stats/prices/${ids}.json?locations=${locations}&qualities=${qualities}`;
  const result = await requestAodpJson(url);
  const headers: Record<string, string> = { 'Cache-Control': 'no-store' };
  if (result.retryAfter) headers['Retry-After'] = result.retryAfter;
  headers['X-AODP-Cache'] = result.cached ? 'HIT' : 'MISS';
  return NextResponse.json(result.body, { status: result.status, headers });
}
