import { getResourceReturnRate } from './gameConstants';

export type ReturnRateMode = 'city' | 'cityFocus' | 'hideout';

export const HIDEOUT_QUALITIES = [1, 2, 3, 4, 5, 6];
export const HIDEOUT_POWERS = [1, 2, 3, 4, 5, 6, 7, 8, 9];

export function getConfiguredReturnRate(
  mode: ReturnRateMode,
  quality: number,
  power: number,
  hideoutFocus: boolean,
  dailyBonus: number,
) {
  if (mode === 'hideout') {
    return getResourceReturnRate({ location: 'hideout', hideoutQuality: quality, hideoutPower: power, useFocus: hideoutFocus, dailyBonus });
  }
  return getResourceReturnRate({ location: 'cityBonus', useFocus: mode === 'cityFocus', dailyBonus });
}
