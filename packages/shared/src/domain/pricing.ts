import { ceilDiv, tengeToTiyn } from './money';

/**
 * Pricing rules (docs/01 §2, §3). Percentages come from platform_settings; defaults match Dias's decisions.
 * Percentages are expressed in basis points (1% = 100 bp) to stay in integers.
 */
export interface PricingParams {
  startPriceBp: number; // 5300 = 53%
  bidStepBp: number; // 300 = +3%
  depositBp: number; // 1000 = 10% of start price
  feeBp: number; // 500 = 5%
  feeSelfAdsBp: number; // 200 = 2%
  /** The «рекламирую сам, 2%» choice (D19: hidden). Off → the flag is ignored and the fee is always `feeBp`. */
  selfAdsEnabled: boolean;
}

export const DEFAULT_PRICING: PricingParams = {
  startPriceBp: 5300,
  bidStepBp: 300,
  depositBp: 1000,
  feeBp: 500,
  feeSelfAdsBp: 200,
  selfAdsEnabled: false,
};

const BP = 10000n;

function assertPositiveTenge(v: bigint, name: string): void {
  if (v <= 0n) throw new Error(`${name} must be positive`);
}

/** Start price in whole tenge: ceil(base × 53%). */
export function startPrice(baseTenge: bigint, p: PricingParams = DEFAULT_PRICING): bigint {
  assertPositiveTenge(baseTenge, 'base');
  return ceilDiv(baseTenge * BigInt(p.startPriceBp), BP);
}

/** Next allowed bid in whole tenge: ceil(current × 103%). */
export function nextBid(currentTenge: bigint, p: PricingParams = DEFAULT_PRICING): bigint {
  assertPositiveTenge(currentTenge, 'current');
  return ceilDiv(currentTenge * (BP + BigInt(p.bidStepBp)), BP);
}

/** Deposit in tiyn: ceil(start × 10%) rounded up to whole tenge. */
export function deposit(startTenge: bigint, p: PricingParams = DEFAULT_PRICING): bigint {
  assertPositiveTenge(startTenge, 'start');
  return tengeToTiyn(ceilDiv(startTenge * BigInt(p.depositBp), BP));
}

/** Fee rate of a lot. While the 2% choice is switched off (`selfAdsEnabled = false`) it is always `feeBp` (D19). */
export function feeBp(selfAdvertising: boolean, p: PricingParams = DEFAULT_PRICING): number {
  if (!p.selfAdsEnabled) return p.feeBp;
  return selfAdvertising ? p.feeSelfAdsBp : p.feeBp;
}

/** The value stored in `lots.self_advertising`: the seller's choice only while the 2% option is on. */
export function effectiveSelfAdvertising(selfAdvertising: boolean | undefined, p: PricingParams = DEFAULT_PRICING): boolean {
  return p.selfAdsEnabled ? !!selfAdvertising : false;
}

/** Platform fee in tiyn: ceil(price × 5% or 2%) rounded up to whole tenge. */
export function fee(
  priceTenge: bigint,
  selfAdvertising: boolean,
  p: PricingParams = DEFAULT_PRICING,
): bigint {
  assertPositiveTenge(priceTenge, 'price');
  return tengeToTiyn(ceilDiv(priceTenge * BigInt(feeBp(selfAdvertising, p)), BP));
}

/**
 * Fee settlement on deal completion (docs/08 §2.3). All values in tiyn. The seller's entry fee `L` covers the fee
 * first, the winner's deposit `D` (on the seller's frozen balance) the rest; what is still uncovered is the seller's
 * debt (paid at the notary). Whatever is left of `L` and `D` becomes available to the seller.
 */
export interface FeeSettlement {
  feeTotal: bigint;
  feeFromListing: bigint;
  feeFromDeposit: bigint;
  /** Part of the entry fee not needed for the fee: back to the seller's available balance. */
  listingReturned: bigint;
  /** Part of the deposit released to the seller. */
  sellerReleased: bigint;
  sellerDebt: bigint;
}

const min = (a: bigint, b: bigint): bigint => (a < b ? a : b);

export function settleFee(depositTiyn: bigint, feeTiyn: bigint, listingFeeTiyn = 0n): FeeSettlement {
  if (depositTiyn < 0n || feeTiyn < 0n || listingFeeTiyn < 0n) throw new Error('Amounts must be non-negative');
  const feeFromListing = min(listingFeeTiyn, feeTiyn);
  const rest = feeTiyn - feeFromListing;
  const feeFromDeposit = min(depositTiyn, rest);
  return {
    feeTotal: feeTiyn,
    feeFromListing,
    feeFromDeposit,
    listingReturned: listingFeeTiyn - feeFromListing,
    sellerReleased: depositTiyn - feeFromDeposit,
    sellerDebt: rest - feeFromDeposit,
  };
}

/** Penalty split for a defaulted winner (docs/01 §3). Values in tiyn. Odd tiyn goes to the seller. */
export interface PenaltySplit {
  penalty: bigint;
  toSeller: bigint;
  toPlatform: bigint;
  refundToBuyer: bigint;
}

export function penaltySplit(depositTiyn: bigint, percent: 100 | 50): PenaltySplit {
  if (depositTiyn < 0n) throw new Error('Deposit must be non-negative');
  if (percent !== 100 && percent !== 50) throw new Error('Penalty percent must be 100 or 50');
  const penalty = percent === 100 ? depositTiyn : ceilDiv(depositTiyn, 2n);
  const toSeller = ceilDiv(penalty, 2n);
  const toPlatform = penalty - toSeller;
  return { penalty, toSeller, toPlatform, refundToBuyer: depositTiyn - penalty };
}
