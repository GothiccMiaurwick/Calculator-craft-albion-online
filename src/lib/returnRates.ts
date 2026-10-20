export type ReturnRateMode = 'city' | 'cityFocus' | 'hideout';

export const HIDEOUT_QUALITIES = [1, 2, 3, 4, 5, 6];
export const HIDEOUT_POWERS = [1, 2, 3, 4, 5, 6, 7, 8, 9];

const HIDEOUT_RETURN_RATES: Record<number, Record<number, number>> = {
  1: { 1: 1, 2: 9.71, 3: 16.32, 4: 21.41, 5: 25.37, 6: 28.44, 7: 31.27, 8: 33.44, 9: 36.31 },
  2: { 1: 5.66, 2: 13.61, 3: 19.68, 4: 24.39, 5: 28.06, 6: 30.92, 7: 33.55, 8: 35.59, 9: 38.27 },
  3: { 1: 9.91, 2: 17.18, 3: 22.78, 4: 27.14, 5: 30.56, 6: 33.22, 7: 35.69, 8: 37.6, 9: 40.12 },
  4: { 1: 13.79, 2: 20.48, 3: 25.65, 4: 29.7, 5: 32.89, 6: 35.38, 7: 37.69, 8: 39.49, 9: 41.86 },
  5: { 1: 17.36, 2: 23.52, 3: 28.32, 4: 32.09, 5: 35.06, 6: 37.4, 7: 39.58, 8: 41.26, 9: 43.5 },
  6: { 1: 20.63, 2: 26.34, 3: 30.8, 4: 34.32, 5: 37.11, 6: 39.3, 7: 41.35, 8: 42.94, 9: 45.05 },
};

const HIDEOUT_FOCUS_RETURN_RATES: Record<number, Record<number, number>> = {
  1: { 1: 37.5, 2: 41.09, 3: 43.98, 4: 46.31, 5: 48.19, 6: 49.69, 7: 51.1, 8: 52.21, 9: 53.7 },
  2: { 1: 39.39, 2: 42.78, 3: 45.5, 4: 47.71, 5: 49.39, 6: 50.92, 7: 52.27, 8: 53.33, 9: 54.75 },
  3: { 1: 41.18, 2: 44.37, 3: 46.95, 4: 49.04, 5: 50.74, 6: 52.1, 7: 53.38, 8: 54.39, 9: 55.75 },
  4: { 1: 42.86, 2: 45.87, 3: 48.32, 4: 50.31, 5: 51.92, 6: 53.22, 7: 54.44, 8: 55.41, 9: 56.71 },
  5: { 1: 44.44, 2: 47.3, 3: 49.62, 4: 51.52, 5: 53.05, 6: 54.29, 7: 55.46, 8: 56.38, 9: 57.63 },
  6: { 1: 45.95, 2: 48.65, 3: 50.86, 4: 52.66, 5: 54.13, 6: 55.31, 7: 56.43, 8: 57.31, 9: 58.51 },
};

function applyDailyBonus(returnRate: number, dailyBonus: number) {
  if (dailyBonus === 0) return returnRate;
  const efficiency = (returnRate / (100 - returnRate)) * 100 + dailyBonus;
  return Number(((efficiency / (100 + efficiency)) * 100).toFixed(2));
}

export function getConfiguredReturnRate(
  mode: ReturnRateMode,
  quality: number,
  power: number,
  hideoutFocus: boolean,
  dailyBonus: number
) {
  if (mode === 'cityFocus') return applyDailyBonus(47.9, dailyBonus);
  if (mode === 'hideout') {
    const rates = hideoutFocus ? HIDEOUT_FOCUS_RETURN_RATES : HIDEOUT_RETURN_RATES;
    return applyDailyBonus(rates[quality]?.[power] ?? 24.8, dailyBonus);
  }
  return applyDailyBonus(24.8, dailyBonus);
}
