import type { Prisma, PrismaClient } from '@prisma/client';
import {
  DEFAULT_AUCTION_SETTINGS,
  DEFAULT_PRICING,
  type AuctionSettings,
  type PricingParams,
} from '@jso/shared';

type Client = Pick<PrismaClient, 'platformSetting'>;

async function stored<T extends object>(prisma: Client, key: string, def: T): Promise<T> {
  const row = await prisma.platformSetting.findUnique({ where: { key } });
  const v = row?.valueJson;
  return v && typeof v === 'object' && !Array.isArray(v) ? { ...def, ...(v as Partial<T>) } : def;
}

/**
 * The rules the demo seeds publish with: the stored settings over the defaults, as the API reads them. So the demo
 * stand gets the fixed advance and the postponement (docs/09 §3), and a database switched to the MVP rules
 * (`applyMvpRules`) gets the 10% deposit and the cancellation, exactly as an admin publication would.
 */
export async function seedRules(
  prisma: Client,
): Promise<{ pricing: PricingParams; auction: AuctionSettings }> {
  return {
    pricing: await stored(prisma, 'pricing', DEFAULT_PRICING),
    auction: await stored(prisma, 'auction', DEFAULT_AUCTION_SETTINGS),
  };
}

/** What an auction row fixes at publication about a missing quorum (docs/09 §3.7). */
export function quorumPolicyOf(a: AuctionSettings): {
  noQuorumAction: string;
  postponeDays: number | null;
  maxPostpones: number;
} {
  return a.noQuorumAction === 'POSTPONE'
    ? { noQuorumAction: 'POSTPONE', postponeDays: a.postponeDays, maxPostpones: a.maxPostpones }
    : { noQuorumAction: 'CANCEL', postponeDays: null, maxPostpones: 0 };
}

/**
 * The rules before stage 16: the 10% deposit, cancellation without a quorum, the guarantee deposit kept on a
 * withdrawal at the seller's request, 5 days for the deal. The regression suites written for them (API tests, e2e)
 * set them explicitly (guide stage 16 §9); the stage-16 suites keep the new defaults.
 */
export const MVP_RULES: Record<string, Record<string, unknown>> = {
  pricing: { depositMode: 'PERCENT' },
  auction: { noQuorumAction: 'CANCEL' },
  listingFee: { keepOnSellerWithdrawal: true },
  deadlines: { notaryDays: 5 },
};

export async function applyMvpRules(prisma: Client): Promise<void> {
  for (const [key, patch] of Object.entries(MVP_RULES)) {
    const row = await prisma.platformSetting.findUnique({ where: { key } });
    const value = {
      ...((row?.valueJson as Record<string, unknown> | null) ?? {}),
      ...patch,
    } as Prisma.InputJsonObject;
    await prisma.platformSetting.upsert({
      where: { key },
      create: { key, valueJson: value },
      update: { valueJson: value, version: { increment: 1 } },
    });
  }
}
