export const MAX_PROXY_IDS = 80;
const MAX_ID_LENGTH = 96;
const ITEM_ID_PATTERN = /^T[1-8]_[A-Z0-9]+(?:_[A-Z0-9]+)*(?:@[1-4])?$/;

export function validateMarketProxyParams(
  searchParams: URLSearchParams,
  allowedParams: readonly string[],
) {
  for (const key of searchParams.keys()) {
    if (!allowedParams.includes(key)) return `Unknown parameter: ${key}`;
  }

  const idsValue = searchParams.get('ids');
  if (!idsValue) return 'Missing ids';
  const ids = idsValue.split(',');
  if (ids.length > MAX_PROXY_IDS) return `Too many ids (maximum ${MAX_PROXY_IDS}).`;
  if (ids.some((id) => id.length > MAX_ID_LENGTH || !ITEM_ID_PATTERN.test(id))) {
    return 'Invalid item id.';
  }
  if (new Set(ids).size !== ids.length) return 'Duplicate item ids are not allowed.';
  return null;
}
