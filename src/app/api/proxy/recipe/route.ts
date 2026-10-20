import { NextRequest, NextResponse } from 'next/server';

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const requestedItemId = searchParams.get('itemId')?.trim().toUpperCase();

  if (!requestedItemId) {
    return NextResponse.json({ error: 'Missing itemId' }, { status: 400 });
  }

  // Albion's recipe endpoint exposes enchanted recipes on the base item's
  // `enchantments` array; requesting `ITEM@2` directly returns 404.
  if (!/^T\d+_[A-Z0-9_]+(?:@[1-4])?$/.test(requestedItemId)) {
    return NextResponse.json({ error: 'Invalid itemId' }, { status: 400 });
  }

  const itemId = requestedItemId.replace(/@[1-4]$/, '');

  try {
    const response = await fetch(`https://gameinfo.albiononline.com/api/gameinfo/items/${encodeURIComponent(itemId)}/data`, {
      headers: {
        'Accept': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36'
      },
      cache: 'no-store'
    });

    if (!response.ok) {
      return NextResponse.json({ error: `Albion recipe API returned ${response.status}` }, { status: response.status });
    }

    const data = await response.json();
    return NextResponse.json(data);
  } catch (error) {
    console.error('Albion recipe request failed:', error);
    return NextResponse.json({ error: 'Failed to fetch recipe' }, { status: 502 });
  }
}
