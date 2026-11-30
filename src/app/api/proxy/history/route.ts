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
  const locations = searchParams.get('locations');
  const timeScale = searchParams.get('time-scale') || '24';
  const qualities = searchParams.get('qualities') || '1,2,3,4';
  const date = searchParams.get('date');
  const endDate = searchParams.get('end_date');

  const validationError = validateMarketProxyParams(searchParams, ['ids', 'server', 'locations', 'time-scale', 'qualities', 'date', 'end_date']);
  if (validationError) {
    return NextResponse.json({ error: validationError }, { status: 400 });
  }
  if (!locations) {
    return NextResponse.json({ error: 'Missing locations' }, { status: 400 });
  }
  if (!Object.hasOwn(BASE_URLS, server)) {
    return NextResponse.json({ error: 'Unsupported market region.' }, { status: 400 });
  }

  const baseUrl = BASE_URLS[server];
  const dateRange = `${date ? `&date=${encodeURIComponent(date)}` : ''}${endDate ? `&end_date=${encodeURIComponent(endDate)}` : ''}`;
  const url = `${baseUrl}/api/v2/stats/history/${ids}.json?locations=${encodeURIComponent(locations)}&time-scale=${timeScale}&qualities=${qualities}${dateRange}`;
  const result = await requestAodpJson(url);
  const headers: Record<string, string> = { 'Cache-Control': 'no-store' };
  if (result.retryAfter) headers['Retry-After'] = result.retryAfter;
  headers['X-AODP-Cache'] = result.cached ? 'HIT' : 'MISS';
  return NextResponse.json(result.body, { status: result.status, headers });
}
