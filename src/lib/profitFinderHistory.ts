import { MIN_DAYS_WITH_SALES, MIN_SOLD_PER_DAY, type FinderRowValues } from './profitFinderCalculation';

export const HISTORY_PRIORITY_COUNT = 200;

export type HistoryVerificationStatus = 'pending' | 'verified' | 'failed';
export type HistoryReferenceKind = 'atypical' | 'unreferenced' | undefined;
export type HistoryPresentation = 'verifying' | 'unreferenced' | 'none';
export type SoldDayPresentation = 'value' | 'verifying' | 'empty';

export function isVerifiedFinderRow(row: Pick<FinderRowValues, 'complete' | 'soldPerDay' | 'soldDaysWithSales' | 'priceWarning'>) {
  return row.complete
    && row.soldPerDay !== null
    && row.soldPerDay >= MIN_SOLD_PER_DAY
    && row.soldDaysWithSales >= MIN_DAYS_WITH_SALES
    && row.priceWarning?.kind !== 'atypical';
}

export function hasFewSalesDays(row: Pick<FinderRowValues, 'soldPerDay' | 'soldDaysWithSales'>) {
  return row.soldPerDay !== null
    && row.soldPerDay >= MIN_SOLD_PER_DAY
    && row.soldDaysWithSales < MIN_DAYS_WITH_SALES;
}

export function calculateDailyPotential(profit: number, soldUnitsInWindow: number | null, windowDays = 7) {
  if (soldUnitsInWindow === null || windowDays <= 0) return null;
  const value = profit * Math.min(soldUnitsInWindow / windowDays, 10);
  return Math.sign(value) * Math.round(Math.abs(value));
}

export function verificationProgressText(checked: number, total: number, locale: 'es' | 'en' = 'es') {
  const safeTotal = Math.max(0, total);
  const safeChecked = Math.min(safeTotal, Math.max(0, checked));
  return locale === 'es'
    ? `Verificando ${safeChecked} de ${safeTotal} candidatos...`
    : `Verifying ${safeChecked} of ${safeTotal} candidates...`;
}

export function compareVerifiedRowsFirst(left: FinderRowValues, right: FinderRowValues) {
  return Number(isVerifiedFinderRow(right)) - Number(isVerifiedFinderRow(left));
}

export function historyVerificationKey(
  server: string,
  itemId: string,
  city: string,
  quality: number,
  windowDays: number,
) {
  return `${server}::${itemId}::${city}::${quality}::${windowDays}`;
}

export function sortHistoryCandidates<T extends { profit: number; itemId: string; city: string }>(candidates: T[]) {
  return [...candidates].sort((a, b) => b.profit - a.profit || a.itemId.localeCompare(b.itemId) || a.city.localeCompare(b.city));
}

export function historyReferencePresentation(status: HistoryVerificationStatus | undefined, warning: HistoryReferenceKind): HistoryPresentation {
  if (warning === 'unreferenced' && status === 'pending') return 'verifying';
  if (warning === 'unreferenced') return 'unreferenced';
  return 'none';
}

export function soldDayPresentation(value: number | null, status: HistoryVerificationStatus | undefined): SoldDayPresentation {
  if (value !== null) return 'value';
  return status === 'pending' ? 'verifying' : 'empty';
}

export function historyResponseStatus(requestSucceeded: boolean): HistoryVerificationStatus {
  // A successful empty response is verified; a failed lookup is finished but remains unverified.
  return requestSucceeded ? 'verified' : 'failed';
}
