/**
 * calcEngine.ts — Pure Financial Calculation Engine
 */

import { ResourceRow } from '@/lib/AppContext';
import { normalizeId } from './items';
import { GAME_CONSTANTS, type SaleExecution } from './gameConstants';

export type ReturnCalculationMode = 'expected' | 'conservative';

export function roundMoneyToSilver(value: number) {
  if (!Number.isFinite(value)) return 0;
  return Math.sign(value) * Math.floor(Math.abs(value) + 0.5);
}

function calculateStationUsageFeeExact(itemValue: number | null | undefined, quantity: number, ratePer100Nutrition: number | null | undefined) {
  if (itemValue === null || itemValue === undefined || ratePer100Nutrition === null || ratePer100Nutrition === undefined) return null;
  const value = Number(itemValue);
  const count = Number(quantity);
  const rate = Number(ratePer100Nutrition);
  if (!Number.isFinite(value) || value < 0 || !Number.isFinite(count) || count < 0 || !Number.isFinite(rate) || rate < 0) return null;
  return value * GAME_CONSTANTS.station.nutritionPerItemValue * count * rate / 100;
}

export function calculateStationUsageFee(itemValue: number | null | undefined, quantity: number, ratePer100Nutrition: number | null | undefined) {
  const exactFee = calculateStationUsageFeeExact(itemValue, quantity, ratePer100Nutrition);
  return exactFee === null ? null : roundMoneyToSilver(exactFee);
}

const RESOURCE_MAP: Record<string, keyof Omit<ResourceRow, 'tier'>> = {
  METALBAR: 'lingote',
  LEATHER:  'cuero',
  PLANKS:   'tablas',
  FIBER:    'tela',
  CLOTH:    'tela',
};

const SPECIAL_INGREDIENT_MARKERS = ['ALCHEMY_RARE', 'SKILLBOOK_STANDARD'];

export function getResourceField(normId: string): keyof Omit<ResourceRow, 'tier'> | undefined {
  const resourceKey = Object.keys(RESOURCE_MAP).find((key) => normId.includes(key));
  return resourceKey ? RESOURCE_MAP[resourceKey] : undefined;
}

function isLocalResourceMaterial(id: string) {
  const normId = normalizeId(id);
  if (isArtifactLikeMaterial(normId)) return false;
  return Boolean(getResourceField(normId));
}

export function isSpecialIngredientMaterial(id: string) {
  const normId = normalizeId(id);
  return SPECIAL_INGREDIENT_MARKERS.some((marker) => normId.includes(marker));
}

export function isArtifactMaterial(id: string) {
  return normalizeId(id).includes('ARTEFACT');
}

export function isArtifactLikeMaterial(id: string) {
  return isArtifactMaterial(id) || isSpecialIngredientMaterial(id);
}

export function isReturnEligibleMaterial(id: string) {
  return isLocalResourceMaterial(id);
}

export function getRequiredPurchaseQuantity(
  perCraftQuantity: number,
  itemQuantity: number,
  returnRate: number,
  returnEligible: boolean,
  mode: ReturnCalculationMode = 'expected',
) {
  const perCraft = Number(perCraftQuantity);
  const quantity = Number(itemQuantity);
  if (!Number.isFinite(perCraft) || !Number.isFinite(quantity) || perCraft <= 0 || quantity <= 0) return 0;

  const rawQuantity = perCraft * quantity;
  if (!returnEligible || rawQuantity <= 0) return rawQuantity;

  const parsedRate = Number(returnRate);
  const returnRatio = Math.min(100, Math.max(0, Number.isFinite(parsedRate) ? parsedRate : 0)) / 100;
  const returned = mode === 'conservative'
    ? Math.floor(rawQuantity * returnRatio)
    : rawQuantity * returnRatio;
  return Math.max(0, rawQuantity - returned);
}

export interface MaterialPurchaseInput {
  id: string;
  perCraftQuantity: number;
  itemQuantity: number;
  returnRate: number;
  returnEligible: boolean;
  returnMode?: ReturnCalculationMode;
}

/** Applies return rounding after combining matching materials at the same rate. */
export function aggregateMaterialPurchaseQuantities(inputs: MaterialPurchaseInput[]) {
  const groups = new Map<string, {
    id: string;
    returnRate: number;
    returnEligible: boolean;
    returnMode: ReturnCalculationMode;
    rawQuantity: number;
  }>();

  for (const input of inputs) {
    const perCraft = Number(input.perCraftQuantity);
    const quantity = Number(input.itemQuantity);
    const rate = Number(input.returnRate);
    if (!input.id || !Number.isFinite(perCraft) || !Number.isFinite(quantity) || perCraft <= 0 || quantity <= 0) continue;

    const returnRate = Math.min(100, Math.max(0, Number.isFinite(rate) ? rate : 0));
    const returnMode = input.returnMode ?? 'expected';
    const key = `${input.id}:${returnRate}:${returnMode}`;
    const group = groups.get(key) ?? {
      id: input.id,
      returnRate,
      returnEligible: input.returnEligible,
      returnMode,
      rawQuantity: 0,
    };
    group.rawQuantity += perCraft * quantity;
    groups.set(key, group);
  }

  const totals = new Map<string, number>();
  for (const group of groups.values()) {
    const returned = group.returnEligible && group.returnRate > 0
      ? group.returnMode === 'conservative'
        ? Math.floor(group.rawQuantity * (group.returnRate / 100))
        : group.rawQuantity * (group.returnRate / 100)
      : 0;
    const purchased = Math.max(0, group.rawQuantity - returned);
    totals.set(group.id, (totals.get(group.id) ?? 0) + purchased);
  }
  return Array.from(totals, ([id, quantity]) => ({ id, quantity }));
}

export function resolvePrice(
  id: string, 
  resources: ResourceRow[], 
  artifactPrices: Record<string, number> = {},
  priceOverrides: Record<string, number> = {},
  marketPrices: Record<string, number> = {}
): number {
  const normId = normalizeId(id);

  const override = Number(priceOverrides[normId]);
  if (priceOverrides[normId] !== undefined && Number.isFinite(override) && override > 0) return override;

  const resourcePrice = findResourcePrice(normId, resources);
  if (resourcePrice !== undefined) return resourcePrice;

  if (isArtifactMaterial(normId)) {
    const artPrice = Number(artifactPrices[normId]);
    if (!isNaN(artPrice) && artPrice > 0) return artPrice;
  }

  const marketPrice = Number(marketPrices[normId]);
  if (!isNaN(marketPrice) && marketPrice > 0) return marketPrice;

  return 0;
}

function findResourcePrice(normId: string, resources: ResourceRow[]): number | undefined {
  const parts = normId.split('_');
  const tier = parts[0];
  const field = getResourceField(normId);
  if (!field) return undefined;

  // Recipe data uses _LEVELn for enchanted resources, while the calculator
  // catalog uses @n. Resolve both to the matching enchanted database row.
  const enchant = Number(normId.match(/(?:@|_LEVEL)([1-4])(?:@\d+)?$/)?.[1] ?? 0);
  const row = resources.find(r => r.tier === `${tier}.${enchant}`);
  if (row && row[field]) return row[field];
  return undefined;
}

interface RawMaterial {
  id:       string;
  quantity: number;
}

export interface CalcInput {
  materials:      RawMaterial[];
  resources:      ResourceRow[];
  artifactPrices: Record<string, number>;
  priceOverrides?: Record<string, number>;
  marketPrices?: Record<string, number>;
  salePrice:      number;   
  returnRate:     number;   
  taxRate:        number;   
  itemQuantity?:  number;   
  returnMode?: ReturnCalculationMode;
  saleExecution?: SaleExecution;
  listingFeeRate?: number;
  stationItemValue?: number | null;
  stationRatePer100Nutrition?: number | null;
}

export interface CalcResult {
  rawTotalCost:    number;   
  returnValue:     number;   
  taxAmount:       number;   
  inversion:       number;   
  gananciaNeta:    number;   
  margenGanancia:  number;   
  initialCash: number;
  netExpectedCost: number;
  stationFee: number | null;
  stationFeeIncluded: boolean;
  saleTaxAmount: number;
  listingFeeAmount: number;
  roiOnInitialCash: number;
  missingMaterials: string[];
  isComplete: boolean;
}

export type MarketCraftingComparisonInput = Omit<CalcInput, 'salePrice' | 'taxRate' | 'saleExecution' | 'listingFeeRate'> & {
  royalSalePrice: number | null;
  blackMarketSalePrice: number | null;
  premium: boolean;
};

export interface MarketCraftingComparison {
  royal: CalcResult | null;
  blackMarket: CalcResult | null;
  winner: 'royal' | 'blackMarket' | null;
}

/** Compares a Royal sell order with an instant sale into an existing BM buy order. */
export function calculateMarketCraftingComparison(input: MarketCraftingComparisonInput): MarketCraftingComparison {
  const { royalSalePrice, blackMarketSalePrice, premium, ...craftingInput } = input;
  const saleTaxRate = premium
    ? GAME_CONSTANTS.marketplace.premiumSaleTaxPct
    : GAME_CONSTANTS.marketplace.nonPremiumSaleTaxPct;
  const listingFeeRate = GAME_CONSTANTS.marketplace.listingSetupFeePct;
  const royal = royalSalePrice !== null && Number.isFinite(royalSalePrice) && royalSalePrice > 0
    ? calculateCrafting({
      ...craftingInput,
      salePrice: royalSalePrice,
      taxRate: saleTaxRate,
      saleExecution: 'sellOrder',
      listingFeeRate,
    })
    : null;
  const blackMarket = blackMarketSalePrice !== null && Number.isFinite(blackMarketSalePrice) && blackMarketSalePrice > 0
    ? calculateCrafting({
      ...craftingInput,
      salePrice: blackMarketSalePrice,
      taxRate: saleTaxRate,
      saleExecution: 'instant',
      listingFeeRate,
    })
    : null;

  const winner = !royal && !blackMarket
    ? null
    : blackMarket && (!royal || blackMarket.gananciaNeta > royal.gananciaNeta)
      ? 'blackMarket'
      : 'royal';
  return { royal, blackMarket, winner };
}

export function calculateCrafting(input: CalcInput): CalcResult {
  const { 
    materials, 
    resources, 
    artifactPrices, 
    priceOverrides = {}, 
    marketPrices = {},
    salePrice, 
    returnRate, 
    taxRate,
    itemQuantity = 1,
    returnMode = 'expected',
    saleExecution = 'instant',
    listingFeeRate = 0,
    stationItemValue = null,
    stationRatePer100Nutrition = null,
  } = input;

  // STEP 1: Calculate raw total cost and identify what is return-eligible
  const parsedQuantity = Number(itemQuantity);
  const safeItemQuantity = Number.isFinite(parsedQuantity) ? Math.max(0, parsedQuantity) : 0;
  const parsedRate = Number(returnRate);
  const safeReturnRate = Math.min(100, Math.max(0, Number.isFinite(parsedRate) ? parsedRate : 0));
  let rawTotalCost = 0;
  let purchaseTotalCost = 0;
  const missingMaterials = new Set<string>();

  for (const mat of materials) {
    const resolvedPrice = resolvePrice(mat.id, resources, artifactPrices, priceOverrides, marketPrices);
    const hasValidPrice = Number.isFinite(resolvedPrice) && resolvedPrice > 0;
    if (!hasValidPrice) missingMaterials.add(mat.id);
    const price = hasValidPrice ? resolvedPrice : 0;
    const parsedPerCraft = Number(mat.quantity);
    const perCraftQuantity = Number.isFinite(parsedPerCraft) ? Math.max(0, parsedPerCraft) : 0;
    const totalMatQuantity = perCraftQuantity * safeItemQuantity;
    const materialCost = (Number(price) || 0) * totalMatQuantity;
    rawTotalCost += materialCost;

    const purchasedQuantity = getRequiredPurchaseQuantity(
      perCraftQuantity,
      safeItemQuantity,
      safeReturnRate,
      isReturnEligibleMaterial(mat.id),
      returnMode,
    );
    purchaseTotalCost += (Number(price) || 0) * purchasedQuantity;
  }

  // STEP 2: Expected mode applies returns to the full batch, including craft one;
  // conservative mode rounds the batch's returned quantity down to whole units.
  const returnValue = Math.max(0, rawTotalCost - purchaseTotalCost);
  const stationFee = calculateStationUsageFeeExact(stationItemValue, safeItemQuantity, stationRatePer100Nutrition);
  const stationFeeIncluded = stationFee !== null;
  const appliedStationFee = stationFee ?? 0;
  const exactInversion = purchaseTotalCost + appliedStationFee;
  const exactInitialCash = rawTotalCost + appliedStationFee;

  // STEP 3: Net revenue after tax
  const parsedSalePrice = Number(salePrice);
  const safeSalePrice = Number.isFinite(parsedSalePrice) ? Math.max(0, parsedSalePrice) : 0;
  const parsedTaxRate = Number(taxRate);
  const safeTaxRate = Math.min(100, Math.max(0, Number.isFinite(parsedTaxRate) ? parsedTaxRate : 0));
  const totalRevenue = safeSalePrice * safeItemQuantity;
  const saleTaxAmount = totalRevenue * (safeTaxRate / 100);
  const parsedListingFeeRate = Number(listingFeeRate);
  const safeListingFeeRate = saleExecution === 'sellOrder'
    ? Math.min(100, Math.max(0, Number.isFinite(parsedListingFeeRate) ? parsedListingFeeRate : 0))
    : 0;
  const listingFeeAmount = totalRevenue * safeListingFeeRate / 100;
  const taxAmount = saleTaxAmount + listingFeeAmount;
  const netRevenue = totalRevenue - taxAmount;

  // STEP 4: Net profit = netRevenue - inversion (rounded once to avoid double-rounding)
  const exactProfit = netRevenue - exactInversion;
  const gananciaNeta = roundMoneyToSilver(exactProfit);

  // STEP 5: Margin = profit / inversion * 100
  const margenGanancia = exactInversion > 0 ? (exactProfit / exactInversion) * 100 : 0;
  const inversion = roundMoneyToSilver(exactInversion);
  const initialCash = roundMoneyToSilver(exactInitialCash);

  return {
    rawTotalCost:    roundMoneyToSilver(rawTotalCost),
    returnValue:     roundMoneyToSilver(returnValue),
    taxAmount:       roundMoneyToSilver(taxAmount),
    inversion:       inversion,
    gananciaNeta:    gananciaNeta,
    margenGanancia:  Number(margenGanancia.toFixed(1)),
    initialCash,
    netExpectedCost: inversion,
    stationFee: stationFeeIncluded ? roundMoneyToSilver(stationFee) : null,
    stationFeeIncluded,
    saleTaxAmount: roundMoneyToSilver(saleTaxAmount),
    listingFeeAmount: roundMoneyToSilver(listingFeeAmount),
    roiOnInitialCash: exactInitialCash > 0 ? Number(((exactProfit / exactInitialCash) * 100).toFixed(1)) : 0,
    missingMaterials: Array.from(missingMaterials),
    isComplete: missingMaterials.size === 0,
  };
}
