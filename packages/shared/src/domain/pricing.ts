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
}

export const DEFAULT_PRICING: PricingParams = {
  startPriceBp: 5300,
  bidStepBp: 300,
  depositBp: 1000,
  feeBp: 500,
  feeSelfAdsBp: 200,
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

export function feeBp(selfAdvertising: boolean, p: PricingParams = DEFAULT_PRICING): number {
  return selfAdvertising ? p.feeSelfAdsBp : p.feeBp;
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

/** Fee settlement on deal completion (docs/01 §3, edge case fee > deposit). All values in tiyn. */
export interface FeeSettlement {
  feeTotal: bigint;
  feeFromDeposit: bigint;
  sellerReleased: bigint;
  sellerDebt: bigint;
}

export function settleFee(depositTiyn: bigint, feeTiyn: bigint): FeeSettlement {
  if (depositTiyn < 0n || feeTiyn < 0n) throw new Error('Amounts must be non-negative');
  const feeFromDeposit = feeTiyn < depositTiyn ? feeTiyn : depositTiyn;
  return {
    feeTotal: feeTiyn,
    feeFromDeposit,
    sellerReleased: depositTiyn - feeFromDeposit,
    sellerDebt: feeTiyn - feeFromDeposit,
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
