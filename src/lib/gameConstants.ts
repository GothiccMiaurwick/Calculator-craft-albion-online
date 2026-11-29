/** Central game assumptions with their provenance. Review after Albion patches. */
export const GAME_CONSTANTS = {
  resourceReturn: {
    /** Source is community-maintained, not an official SBI wiki; confirm in-game after patches. */
    cityProductionBonus: 18,
    // Calibrated against the established 24.8% city-specialty return and the
    // 34.63% return shown by AlbionPrinter with a +20% daily bonus.
    citySpecialtyProductionBonus: 32.9753709652746,
    focusProductionBonus: 59,
    hideoutQualityProductionBonus: [1, 6, 11, 16, 21, 26],
    hideoutPowerProductionBonus: [0, 9.75, 18.5, 26.25, 33, 38.75, 44.5, 50.25, 56],
    dailyProductionBonuses: [0, 10, 20],
    source: 'https://wiki.albiononline.com/wiki/Resource_return_rate',
    officialValuesVerified: false,
  },
  marketplace: {
    // Preserves existing assumptions; not re-confirmed in a current official game document.
    premiumSaleTaxPct: 4,
    nonPremiumSaleTaxPct: 8,
    listingSetupFeePct: 2.5,
    saleTaxSource: 'https://forum.albiononline.com/index.php/Thread/169251-44-Increase-in-Market-Taxes/',
    currentValuesVerified: false,
  },
  station: {
    nutritionPerItemValue: 0.1125,
    formulaSource: 'https://forum.albiononline.com/index.php/Thread/167434-Explaining-Crafting-Tax-and-more/',
    formulaVerified: false,
    defaultRateSilverPer100Nutrition: null as number | null,
  },
  marketData: { staleAfterMinutes: 60, sourceName: 'Albion Online Data Project' },
} as const;

export const CALCULATOR_TAX_RATES = {
  premium: 6.5,
  nonPremium: 10.5,
} as const;

export type SaleExecution = 'instant' | 'sellOrder';

export function getMarketplaceTaxRate(premium: boolean, execution: SaleExecution): number {
  const saleTax = premium
    ? GAME_CONSTANTS.marketplace.premiumSaleTaxPct
    : GAME_CONSTANTS.marketplace.nonPremiumSaleTaxPct;
  return saleTax + (execution === 'sellOrder' ? GAME_CONSTANTS.marketplace.listingSetupFeePct : 0);
}

export function getResourceReturnRate(input: {
  location: 'city' | 'cityBonus' | 'hideout';
  hideoutQuality?: number;
  hideoutPower?: number;
  useFocus?: boolean;
  dailyBonus?: number;
}): number {
  const { resourceReturn } = GAME_CONSTANTS;
  const qualityIndex = Math.min(6, Math.max(1, Math.round(input.hideoutQuality ?? 1)));
  const powerIndex = Math.min(9, Math.max(1, Math.round(input.hideoutPower ?? 1)));
  const productionBonus = input.location === 'hideout'
    ? resourceReturn.hideoutQualityProductionBonus[qualityIndex - 1] + resourceReturn.hideoutPowerProductionBonus[powerIndex - 1]
    : input.location === 'cityBonus'
      ? resourceReturn.citySpecialtyProductionBonus
      : resourceReturn.cityProductionBonus;
  const totalBonus = productionBonus + (input.useFocus ? resourceReturn.focusProductionBonus : 0) + Math.max(0, input.dailyBonus ?? 0);
  // Keep full precision for cost/profit calculations. The UI rounds this value
  // for display, but rounding here changes the effective material return rate.
  return 100 * totalBonus / (100 + totalBonus);
}
