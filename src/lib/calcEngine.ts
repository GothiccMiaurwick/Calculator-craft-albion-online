/**
 * calcEngine.ts — Pure Financial Calculation Engine
 */

import { ResourceRow } from '@/lib/AppContext';
import { normalizeId } from './items';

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
  returnEligible: boolean
) {
  const perCraft = Number(perCraftQuantity);
  const quantity = Number(itemQuantity);
  if (!Number.isFinite(perCraft) || !Number.isFinite(quantity) || perCraft <= 0 || quantity <= 0) return 0;

  const rawQuantity = perCraft * quantity;
  if (!returnEligible || rawQuantity <= 0) return rawQuantity;

  const parsedRate = Number(returnRate);
  const returnRatio = Math.min(100, Math.max(0, Number.isFinite(parsedRate) ? parsedRate : 0)) / 100;
  // First craft uses full materials; subsequent crafts benefit from returns
  return rawQuantity - Math.floor(Math.max(0, rawQuantity - perCraft) * returnRatio);
}

export interface MaterialPurchaseInput {
  id: string;
  perCraftQuantity: number;
  itemQuantity: number;
  returnRate: number;
  returnEligible: boolean;
}

/** Applies return rounding after combining matching materials at the same rate. */
export function aggregateMaterialPurchaseQuantities(inputs: MaterialPurchaseInput[]) {
  const groups = new Map<string, {
    id: string;
    returnRate: number;
    returnEligible: boolean;
    rawQuantity: number;
    reducibleQuantity: number;
  }>();

  for (const input of inputs) {
    const perCraft = Number(input.perCraftQuantity);
    const quantity = Number(input.itemQuantity);
    const rate = Number(input.returnRate);
    if (!input.id || !Number.isFinite(perCraft) || !Number.isFinite(quantity) || perCraft <= 0 || quantity <= 0) continue;

    const returnRate = Math.min(100, Math.max(0, Number.isFinite(rate) ? rate : 0));
    const key = `${input.id}:${returnRate}`;
    const group = groups.get(key) ?? {
      id: input.id,
      returnRate,
      returnEligible: input.returnEligible,
      rawQuantity: 0,
      reducibleQuantity: 0,
    };
    group.rawQuantity += perCraft * quantity;
    group.reducibleQuantity += perCraft * (quantity - 1);
    groups.set(key, group);
  }

  const totals = new Map<string, number>();
  for (const group of groups.values()) {
    const purchased = group.returnEligible && group.returnRate > 0
      ? group.rawQuantity - Math.floor(Math.max(0, group.reducibleQuantity) * (group.returnRate / 100))
      : group.rawQuantity;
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

  const resourcePrice = findResourcePrice(normId, resources);
  if (resourcePrice !== undefined) return resourcePrice;

  if (isArtifactMaterial(normId)) {
    const artPrice = Number(artifactPrices[normId]);
    if (!isNaN(artPrice) && artPrice > 0) return artPrice;
  }

  if (priceOverrides[normId] !== undefined) {
    const ovr = Number(priceOverrides[normId]);
    if (!isNaN(ovr) && ovr > 0) return ovr;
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

  let enchant = 0;
  if (normId.includes('@')) enchant = parseInt(normId.split('@')[1], 10) || 0;
  const row = resources.find(r => r.tier === `${tier}.${enchant}`);
  if (row && row[field]) return row[field];
  return undefined;
}

interface RawMaterial {
  id:       string;
  quantity: number;
}

interface CalcInput {
  materials:      RawMaterial[];
  resources:      ResourceRow[];
  artifactPrices: Record<string, number>;
  priceOverrides?: Record<string, number>;
  marketPrices?: Record<string, number>;
  salePrice:      number;   
  returnRate:     number;   
  taxRate:        number;   
  itemQuantity?:  number;   
}

interface CalcResult {
  rawTotalCost:    number;   
  returnValue:     number;   
  taxAmount:       number;   
  inversion:       number;   
  gananciaNeta:    number;   
  margenGanancia:  number;   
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
    itemQuantity = 1 
  } = input;

  // STEP 1: Calculate raw total cost and identify what is return-eligible
  const parsedQuantity = Number(itemQuantity);
  const safeItemQuantity = Number.isFinite(parsedQuantity) ? Math.max(0, parsedQuantity) : 0;
  const parsedRate = Number(returnRate);
  const safeReturnRate = Math.min(100, Math.max(0, Number.isFinite(parsedRate) ? parsedRate : 0));
  let rawTotalCost = 0;
  let purchaseTotalCost = 0;

  for (const mat of materials) {
    const price = resolvePrice(mat.id, resources, artifactPrices, priceOverrides, marketPrices);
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
    );
    purchaseTotalCost += (Number(price) || 0) * purchasedQuantity;
  }

  // STEP 2: Calculate the purchase cost with the same whole-material return
  // rule as the planner: the first craft cannot benefit from returned materials.
  const returnValue = Math.max(0, rawTotalCost - purchaseTotalCost);
  const inversion = Math.round(purchaseTotalCost);

  // STEP 3: Net revenue after tax
  const parsedSalePrice = Number(salePrice);
  const safeSalePrice = Number.isFinite(parsedSalePrice) ? Math.max(0, parsedSalePrice) : 0;
  const parsedTaxRate = Number(taxRate);
  const safeTaxRate = Math.min(100, Math.max(0, Number.isFinite(parsedTaxRate) ? parsedTaxRate : 0));
  const totalRevenue = safeSalePrice * safeItemQuantity;
  const taxAmount = totalRevenue * (safeTaxRate / 100);
  const netRevenue = totalRevenue - taxAmount;

  // STEP 4: Net profit = netRevenue - inversion (rounded once to avoid double-rounding)
  const gananciaNeta = Math.round(netRevenue - inversion);

  // STEP 5: Margin = profit / inversion * 100
  const margenGanancia = inversion > 0 ? (gananciaNeta / inversion) * 100 : 0;

  return {
    rawTotalCost:    Number(rawTotalCost.toFixed(2)),
    returnValue:     Number(returnValue.toFixed(2)),
    taxAmount:       Number(taxAmount.toFixed(2)),
    inversion:       inversion,
    gananciaNeta:    gananciaNeta,
    margenGanancia:  Number(margenGanancia.toFixed(1)),
  };
}
