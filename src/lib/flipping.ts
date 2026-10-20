export type FlipCalculationInput = {
  royalPurchasePrice: number;
  blackMarketBid: number;
  premium: boolean;
  transportCost?: number;
};

export type FlipCalculation = {
  saleTax: number;
  taxSilver: number;
  netSale: number;
  totalCost: number;
  profit: number;
  margin: number;
};

/** Instant buy on Royal and instant sell into the Black Market's best bid. */
export function calculateFlip(input: FlipCalculationInput): FlipCalculation | null {
  const purchase = Number(input.royalPurchasePrice);
  const bid = Number(input.blackMarketBid);
  const transport = Number(input.transportCost ?? 0);
  if (![purchase, bid, transport].every(Number.isFinite) || purchase <= 0 || bid <= 0 || transport < 0) return null;

  const saleTax = input.premium ? 4 : 8;
  const taxSilver = Math.ceil(bid * saleTax / 100);
  const netSale = bid - taxSilver;
  const totalCost = purchase + transport;
  const profit = netSale - totalCost;
  return { saleTax, taxSilver, netSale, totalCost, profit, margin: profit / totalCost * 100 };
}
